"use strict";

function initPanels() {
  const panels = {showLibrary:"libraryPanel",showPricing:"pricingPanel"};
  function select(button) {
    $("workspace").hidden = !!panels[button];
    for (const [id,panel] of Object.entries(panels)) {
      $(panel).hidden = id !== button;
      if (id === button) $(panel).dispatchEvent(new Event("studio-open"));
    }
    for (const id of ["showGeneration",...Object.keys(panels)]) {
      $(id).setAttribute("aria-pressed",String(id === button));
    }
  }
  for (const id of ["showGeneration",...Object.keys(panels)]) {
    $(id).addEventListener("click",() => select(id));
  }
}

// Windows stores a DPAPI envelope at the original key. Migration never changes
// the plaintext snapshot until the server has verified its round trip.
async function profileOperation(action,value) {
  const response = await fetch("/local/"+action, {method:"POST", mode:"same-origin",
    credentials:"omit",redirect:"error",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({value})});
  const result = await response.json();
  if (!response.ok || typeof result.value !== "string" || !result.value)
    throw new Error(result.message || "Windows 加密服务不可用。");
  return result.value;
}

async function protectedProfile(text) {
  if (!document.documentElement.dataset.dpapi) throw new Error("请从 Windows 工作台保存加密配置。");
  const data = await profileOperation("protect",text);
  return JSON.stringify({app:"hy3d-tokenhub-studio",protection:"DPAPI-v1",data});
}

async function loadProfile() {
  const stored = localStorage.getItem(profileStorageKey);
  if (!stored) { loadedProfile = stored; return; }
  const parsed = JSON.parse(stored);
  if (parsed.protection === "DPAPI-v1") {
    restoreProfile(await profileOperation("unprotect",parsed.data));
    profileStatus("已用当前 Windows 用户解锁本机配置。图片请重新选择。");
  } else {
    restoreProfile(stored);
    profileStatus("已恢复旧版配置。图片请重新选择。");
    if (document.documentElement.dataset.dpapi) {
      try {
        const next = await protectedProfile(stored);
        if (localStorage.getItem(profileStorageKey) !== stored) throw new Error();
        localStorage.setItem(profileStorageKey,next);
        loadedProfile = next;
        profileStatus("已恢复旧配置并用 Windows 加密保存。图片请重新选择。");
        return;
      } catch {
        profileStatus("已读取旧配置，自动加密未完成。原存档未被覆盖，请稍后重新保存。",true);
      }
    }
  }
  loadedProfile = stored;
}

const presetKey = "hy3d-tokenhub-studio.presets";
function initPresets() {
  const list = $("presetList");
  const name = $("presetName");
  const notice = (text,error=false) => {
    $("presetMessage").textContent = text;
    $("presetMessage").classList.toggle("error",error);
  };
  const fields = ["model","generation","mode","prompt","format","faces","polygon","pbr","strict",
    "flashStyle","resolution","textureFormat","seamless","lighting","ao"];
  function read() {
    const rows = JSON.parse(localStorage.getItem(presetKey) || "[]");
    if (!Array.isArray(rows)) throw new Error("预设记录损坏。");
    return rows;
  }
  function render(selected) {
    list.replaceChildren(...read().map(row => new Option((row.provider==="hy"?"混元":"Tripo")+" · "+row.name,row.name)));
    if (selected) list.value = selected;
    $("usePreset").disabled = $("deletePreset").disabled = !list.length;
    if (!list.length) list.add(new Option("还没有预设",""));
  }
  function handle(id,fn) {
    $(id).onclick = () => {
      try { fn(read()); }
      catch (error) { notice("无法处理预设。"+error.message,true); }
    };
  }
  handle("addPreset",rows => {
    const label = name.value.trim();
    if (!label) return notice("请输入预设名称。",true);
    if (rows.some(r => r.name === label) && !confirm("覆盖同名预设？")) return;
    const snapshot = JSON.parse(encodeProfile(false));
    const {provider,action,drafts} = snapshot.tripo;
    const data = provider === "hy" ? Object.fromEntries(fields.map(key => [key,snapshot.settings[key]]))
      : {action,values:drafts[action]};
    const next = [{name:label,provider,data},...rows.filter(r => r.name !== label)];
    localStorage.setItem(presetKey,JSON.stringify(next));
    name.value = "";
    render(label);
    notice("已保存「"+label+"」。");
  });
  handle("usePreset",rows => {
    if (busy || polling || tripo.isBusy()) return notice("请先等待请求结束或停止轮询。",true);
    const row = rows.find(r => r.name === list.value);
    if (!row) return render();
    if (row.provider === "hy") {
      const current = JSON.parse(encodeProfile(false));
      for (const key of fields) current.settings[key] = row.data[key];
      // The v1 snapshot restores only the Hy form. Keep all credentials intact.
      restoreProfile(JSON.stringify({app:current.app,version:1,settings:current.settings}));
      $("showHy").click();
    } else {
      tripo.applyPreset(row.data);
      $("showTripo").click();
    }
    notice("已应用「"+row.name+"」。请核对输入文件后再提交。");
    $("presets").open = false;
  });
  handle("deletePreset",rows => {
    if (!list.value || !confirm("删除预设「"+list.value+"」？")) return;
    localStorage.setItem(presetKey,JSON.stringify(rows.filter(r => r.name !== list.value)));
    render();
    notice("已删除预设。");
  });
  try { render(); } catch { notice("无法读取本机预设。",true); }
  return () => { localStorage.removeItem(presetKey); render(); notice(""); };
}

// Persist only metadata of accepted tasks. Recovery can query an ID, never
// submit input again. Separate keys prevent two tabs from losing each other's IDs.
function initPendingTasks() {
  const prefix = "hy3d-tokenhub-studio.task.";
  const tasks = new Map();
  const timers = new Map();
  const messages = new Map();
  const key = (provider,id) => prefix + provider+"."+id;
  function render() {
    window.studioDesk?.render();
    $("pendingPanel").hidden = !tasks.size;
    $("pendingList").replaceChildren();
    for (const [k,entry] of tasks) {
      const row = document.createElement("div");
      row.className = "asset";
      const label = document.createElement("span");
      label.textContent = [entry.provider === "hy" ? "混元" : "Tripo",entry.model || entry.type,
        entry.id,messages.get(k) || "已记录，重启可恢复"].filter(Boolean).join(" · ");
      const actions = document.createElement("div");
      actions.className = "actions";
      const action = (text,fn) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = text;
        button.onclick = fn;
        actions.append(button);
      };
      if (timers.has(k)) action("暂停恢复",() => { pause(k); messages.set(k,"已暂停"); render(); });
      else action("恢复查询",() => {
        if (entry.provider === "hy" ? busy || polling : tripo.isBusy())
          return profileStatus("此平台已在查询或提交，请先等待或停止当前轮询。",true);
        resume(k);
      });
      action("移除记录",() => {
        if (confirm("仅移除本机恢复记录，云端任务不受影响。继续吗？")) finish(entry.provider,entry.id);
      });
      row.append(label,actions);
      $("pendingList").append(row);
    }
  }
  function pause(k) {
    clearTimeout(timers.get(k));
    timers.delete(k);
  }
  function finish(provider,id) {
    const k = key(provider,id);
    pause(k);
    tasks.delete(k);
    messages.delete(k);
    try { localStorage.removeItem(k); } catch { /* User may disable storage. */ }
    render();
  }
  function track(provider,id,details) {
    const {model,type,estimate,format} = details;
    const entry = {provider,id,model,type,estimate,format,time:Date.now()};
    const k = key(provider,id);
    tasks.set(k,entry);
    try { localStorage.setItem(k,JSON.stringify(entry)); }
    catch { messages.set(k,"未能保存，请复制任务 ID"); }
    render();
  }
  function resume(k) {
    const entry = tasks.get(k);
    if (!entry || timers.has(k)) return;
    const {provider,id,model,estimate} = entry;
    if (!$(provider === "hy" ? "key" : "trKey").value.trim()) {
      messages.set(k,"请填写对应平台密钥后恢复"); render(); return;
    }
    const until = Date.now()+30*60*1000;
    async function tick() {
      if (!timers.has(k)) return;
      if (Date.now() >= until) {
        pause(k); messages.set(k,"查询已满 30 分钟，可手动恢复"); render(); return;
      }
      try {
        if (localStorage.getItem(k) === null) return finish(provider,id);
        let state;
        if (provider === "hy") {
          if (estimate != null) hySubmitted.set(model+":"+id,estimate);
          const data = await api("query",{model,id},false);
          if (!timers.has(k)) return;
          rememberHyResult(model,id,data);
          state = data.status;
        } else state = await tripo.resumeTask(entry);
        if (!timers.has(k)) return;
        if (["completed","success","failed","expired","cancelled","banned"].includes(state)) {
          finish(provider,id);
          const done = ["completed","success"].includes(state);
          profileStatus("已恢复任务 "+id+(done ? "，请查看生成结果或历史产物。" : "，状态为 "+state+"。"),!done);
          return;
        }
        messages.set(k,"正在恢复查询");
        timers.set(k,setTimeout(tick,6000));
      } catch {
        pause(k); messages.set(k,"恢复失败，请核对密钥、网络或任务有效期后重试");
      }
      render();
    }
    messages.set(k,"正在恢复查询");
    timers.set(k,setTimeout(tick,50));
    render();
  }
  function load() {
    try {
      for (const k of Object.keys(localStorage).filter(k => k.startsWith(prefix))) {
        try {
          const entry = JSON.parse(localStorage.getItem(k));
          if (!["hy","tripo"].includes(entry.provider) || !/^[a-zA-Z0-9_-]{1,128}$/.test(entry.id)
            || k !== key(entry.provider,entry.id) || !Number.isFinite(entry.time)) continue;
          if (entry.provider === "hy" && !Array.from($("queryModel").options).some(o => o.value === entry.model)) continue;
          tasks.set(k,entry);
          if (entry.provider === "hy" && Date.now()-entry.time >= 86400000) messages.set(k,"已超过 24 小时查询期");
          else resume(k);
        } catch { /* Skip a single damaged record. */ }
      }
    } catch { /* Storage unavailable. */ }
    render();
  }
  return {track,finish,load,export:() => Array.from(tasks.values()),forget() {
    for (const entry of tasks.values()) finish(entry.provider,entry.id);
  }};
}

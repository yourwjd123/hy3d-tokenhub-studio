"use strict";

// Every leaf in the rate table is an integer credit count except the two
// conversion factors (fen per credit). Only data, never JS, is downloaded.
const RATE_KEY = "hy3d-tokenhub-studio.pricing";
const COST_KEY = "hy3d-tokenhub-studio.costs";
const COST_LIMIT = 2000;
let pricing = DEFAULT_PRICING;

function validatePricing(table) {
  function valid(value,template,key) {
    if (key === "schema") return value === template;
    if (key === "updated") {
      if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
      const day = new Date(value);
      return Number.isFinite(+day) && day.toISOString().startsWith(value);
    }
    if (typeof template === "number") {
      return Number.isInteger(value) && (key === "centPerCredit"
        ? value > 0 && value <= 10000 : value >= 0 && value <= 100000);
    }
    const keys = Object.keys(template);
    return value && typeof value === "object" && !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every(k => Object.hasOwn(value,k) && valid(value[k],template[k],k));
  }
  if (!valid(table,DEFAULT_PRICING)) throw new Error("价目表版本、日期或数值无效。请导出当前价目表作为模板。");
  return table;
}

function parsePaidAmount(value) {
  return ["string","number"].includes(typeof value) && /^\d{1,9}(\.\d{1,2})?$/.test(String(value))
    ? Math.round(Number(value)*100) : null;
}

// Keep only billing fields. Profile secrets, signed links and source inputs
// must never be copied to the ledger or pricing JSON.
function mergeCost(rows,entry) {
  if (!entry || !["hy","tripo"].includes(entry.provider) || typeof entry.id !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(entry.id)) return;
  const {provider,id} = entry;
  const key = provider+":"+id;
  const row = rows.get(key) || {provider,id};
  for (const field of ["model","type"]) {
    if (typeof entry[field] === "string" && entry[field]) row[field] = entry[field].slice(0,80);
  }
  for (const field of ["actual","estimate","manual"]) {
    const value = entry[field];
    if (Number.isSafeInteger(value) && value >= 0 && value <= 100000000000) row[field] = value;
  }
  row.created = resultTime(entry.created) || row.created || resultTime(entry.updated) || Date.now();
  rows.set(key,row);
  return row;
}

function readCosts() {
  const rows = new Map();
  const stored = localStorage.getItem(COST_KEY);
  if (stored) {
    const entries = JSON.parse(stored);
    if (!Array.isArray(entries)) throw new Error("无效记录");
    for (const entry of entries) mergeCost(rows,entry);
  }
  return rows;
}

function forgetCosts() {
  localStorage.removeItem(COST_KEY);
  if ($("costWarning")) $("costWarning").hidden = true;
}

function recordCost(entry,clearManual = false) {
  try {
    const rows = readCosts();
    const row = mergeCost(rows,entry);
    if (!row) return;
    if (clearManual) delete row.manual;
    const latest = Array.from(rows.values()).sort((a,b) => b.created-a.created).slice(0,COST_LIMIT);
    if (!latest.includes(row)) throw new Error("超过上限");
    localStorage.setItem(COST_KEY,JSON.stringify(latest));
    if ($("costWarning")) $("costWarning").hidden = true;
  } catch {
    if ($("costWarning")) $("costWarning").hidden = false;
  }
  if ($("pricingPanel") && !$("pricingPanel").hidden) renderCosts();
}

function billingDay(timestamp) {
  const d = new Date(timestamp);
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
}

function renderCosts() {
  const costs = new Map();
  for (const entry of taskHistory.export()) mergeCost(costs,entry);
  try {
    for (const entry of readCosts().values()) mergeCost(costs,entry);
  } catch {
    $("costWarning").hidden = false;
  }
  const names = {hy:"混元",tripo:"Tripo"};
  const rows = Array.from(costs.values()).sort((a,b) => b.created-a.created).map(row => {
    const model = row.model || row.type || "未标明";
    const label = Object.hasOwn(TRIPO_MODELS,model) ? TRIPO_MODELS[model].name : model;
    return {...row,date:billingDay(row.created),label,paid:row.manual ?? row.actual};
  });
  const [from,to,provider,model,group] = ["costFrom","costTo","costProvider","costModel","costGroup"].map($);
  const models = Array.from(new Set(rows.filter(row => !provider.value || row.provider === provider.value)
    .map(row => row.label))).sort();
  const selected = model.value;
  model.replaceChildren(new Option("全部模型",""),...models.map(value => new Option(value,value)));
  if (models.includes(selected)) model.value = selected;
  const filtered = rows.filter(row =>
    (!from.value || row.date >= from.value) && (!to.value || row.date <= to.value) &&
    (!provider.value || row.provider === provider.value) && (!model.value || row.label === model.value));
  const totals = new Map();
  const overall = {paid:0,known:0,estimated:0,quoted:0,count:0};
  for (const row of filtered) {
    const platform = names[row.provider];
    const label = {provider:platform,date:row.date,model:platform+" · "+row.label}[group.value];
    if (!totals.has(label)) totals.set(label,{paid:0,known:0,estimated:0,quoted:0,count:0});
    for (const total of [overall,totals.get(label)]) {
      total.count++;
      if (row.paid != null) {
        total.known++;
        total.paid += row.paid;
      } else if (row.estimate != null) {
        total.quoted++;
        total.estimated += row.estimate;
      }
    }
  }
  const summary = total => total.count+" 笔 · 已知实付 "+(total.known ? yuan(total.paid) : "—")+
    "（"+total.known+" 笔） · 仅估价 "+(total.quoted ? yuan(total.estimated) : "—")+
    "（"+total.quoted+" 笔） · 金额未知 "+(total.count-total.known-total.quoted)+" 笔";
  $("costSummary").textContent = from.value && to.value && from.value > to.value
    ? "开始日期不能晚于结束日期。" : filtered.length ? summary(overall) : "所选范围内暂无任务。";
  const node = (tag,text,cls="") => {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
  };
  const groups = $("costGroups");
  groups.replaceChildren();
  for (const [label,total] of totals) {
    const item = node("div","","asset");
    item.append(node("strong",label),node("span",summary(total)));
    groups.append(item);
  }
  const items = $("costItems");
  let limit = 20;
  function renderPage() {
    items.replaceChildren();
    for (const row of filtered.slice(0,limit)) {
      const item = node("div","","asset history-entry");
      const info = node("div","","stack");
      info.append(node("strong",row.date+" · "+names[row.provider]+" · "+row.label),
        node("small",row.id),node("span",[
          row.paid != null ? (row.manual != null ? "手填实付 " : "实付 ")+yuan(row.paid) : "未记录实付",
          row.estimate != null ? "提交估价 "+yuan(row.estimate) : ""
        ].filter(Boolean).join(" · ")));
      const edit = node("button",row.manual != null ? "修改实付" : "登记实付");
      edit.type = "button";
      edit.onclick = () => {
        const input = prompt("请输入账单实际扣款（元），最多两位小数。留空可取消手填金额。",
          row.paid != null ? (row.paid/100).toFixed(2) : "");
        if (input === null) return;
        const value = input.trim();
        const manual = parsePaidAmount(value);
        if (value && manual === null) return alert("请输入有效的非负金额，最多两位小数。");
        recordCost({...row,manual},!value);
      };
      item.append(info,edit);
      items.append(item);
    }
    $("costMore").hidden = filtered.length <= limit;
  }
  $("costMore").onclick = () => { limit += 20; renderPage(); };
  renderPage();
}

function initPricing() {
  const panel = $("pricingPanel");
  panel.innerHTML = `
    <section class="card stack">
      <h2>费用统计</h2>
      <div class="actions">
        <label class="field">开始日期<input type="date" id="costFrom"></label>
        <label class="field">结束日期<input type="date" id="costTo"></label>
        <label class="field">平台<select id="costProvider"><option value="">全部平台</option><option value="hy">混元</option><option value="tripo">Tripo</option></select></label>
        <label class="field">模型或操作<select id="costModel"></select></label>
        <label class="field">分组<select id="costGroup"><option value="provider">按平台</option><option value="date">按日期</option><option value="model">按模型</option></select></label>
      </div>
      <strong id="costSummary" class="message" role="status"></strong>
      <p id="costWarning" hidden class="message error">部分费用记录无法读取或保存。请检查浏览器存储和记录上限。</p>
      <div id="costGroups"></div>
      <small>按本地日期及平台内任务 ID 去重。统计本机最近 2,000 笔和历史产物。实付取自接口、历史记录或手填账单，未返回金额的任务可在明细中登记。仅估价含未结算或失败的任务，不计入实付。未计 COS 费用。</small>
      <details><summary>任务明细与实付登记</summary>
        <div id="costItems"></div>
        <button id="costMore" type="button" hidden>显示更多</button>
      </details>
    </section>
    <section class="card stack">
      <h2>估价设置</h2>
      <p id="pricingVersion"></p>
      <div class="actions">
        <button id="syncPricing" type="button" class="primary">从 GitHub 更新价目表</button>
        <button id="exportPricing" type="button">导出价目表</button>
        <button id="importPricing" type="button">导入价目表</button>
        <button id="resetPricing" type="button">恢复内置价目表</button>
        <input type="file" id="pricingFile" hidden accept=".json,application/json">
      </div>
      <small>价目表由本项目维护。可导出 JSON，修改后再导入。centPerCredit 表示每积分值多少分钱，其余价格以积分为单位。更改仅影响后续估价，历史金额保持不变。</small>
      <p id="pricingStatus" class="message" role="status" hidden></p>
    </section>`;
  for (const id of ["costFrom","costTo","costProvider","costModel","costGroup"]) $(id).onchange = renderCosts;
  panel.addEventListener("studio-open",renderCosts);
  const status = (message,error=false) => {
    const output = $("pricingStatus");
    output.textContent = message;
    output.classList.toggle("error",error);
    output.hidden = false;
  };
  function apply(table) {
    pricing = table;
    $("pricingVersion").textContent = (table === DEFAULT_PRICING ? "内置" : "本机") +
      "价目表 · "+table.updated+" · 每积分混元 "+yuan(table.hy.centPerCredit)+" / Tripo "+yuan(table.tripo.centPerCredit);
    updateHyQuote();
    tripo.refreshQuote();
  }
  async function change(load) {
    const buttons = panel.querySelectorAll("#syncPricing,#importPricing,#resetPricing");
    for (const button of buttons) button.disabled = true;
    try {
      const table = validatePricing(await load());
      if (table.updated < pricing.updated && !confirm("所选价目表日期早于当前版本，确定替换吗？")) {
        status("已保留当前价目表。");
        return;
      }
      if (table === DEFAULT_PRICING) localStorage.removeItem(RATE_KEY);
      else localStorage.setItem(RATE_KEY,JSON.stringify(table));
      apply(table);
      status("已应用价目表，混元与 Tripo 估价已刷新。");
    } catch (error) {
      status(error instanceof SyntaxError ? "价目表 JSON 格式错误。" : error.message || "无法更新价目表。",true);
    } finally {
      for (const button of buttons) button.disabled = false;
    }
  }
  $("resetPricing").onclick = () => change(() => DEFAULT_PRICING);
  $("syncPricing").onclick = () => change(async () => {
    status("正在获取项目价目表…");
    const response = await fetch("/local/pricing",{method:"POST",headers:{"Content-Type":"application/json"},
      body:"{}",credentials:"omit",mode:"same-origin",redirect:"error"});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || data.message || "无法获取价目表，请稍后重试。");
    return data;
  });
  $("importPricing").onclick = () => $("pricingFile").click();
  $("pricingFile").onchange = () => {
    const file = $("pricingFile").files[0];
    $("pricingFile").value = "";
    if (file) change(async () => {
      if (file.size > 65536) throw new Error("价目表不能超过 64 KB。");
      return JSON.parse(await file.text());
    });
  };
  $("exportPricing").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(pricing,null,2)],{type:"application/json"}));
    a.download = "pricing.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href),1000);
  };
  let saved = DEFAULT_PRICING;
  try {
    const stored = localStorage.getItem(RATE_KEY);
    if (stored !== null) saved = validatePricing(JSON.parse(stored));
  } catch {
    status("本机价目表无法读取，当前使用内置价目表。",true);
  }
  apply(saved);
  if (!panel.hidden) renderCosts();
}

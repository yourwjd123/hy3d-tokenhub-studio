"use strict";

async function libraryRequest(action,body = {}) {
  let response,data;
  try {
    response = await fetch("/library/"+action,{
      method:"POST",mode:"same-origin",redirect:"error",credentials:"omit",
      headers:{"Content-Type":"application/json"},body:JSON.stringify(body)
    });
    data = await response.json();
  } catch {
    throw new Error("无法连接本地模型库。请检查工作台是否仍在运行。");
  }
  if (!response.ok || data.error) throw new Error(data.message || data.error || "模型库操作失败。");
  return data;
}

function libraryExtension(asset) {
  const suffix = new URL(asset.url).pathname.match(/\.([a-z0-9]{1,8})$/i)?.[1];
  const ext = (suffix || asset.extension || (asset.type === "obj" ? "zip" : asset.type)).toLowerCase();
  return /^(glb|gltf|fbx|obj|stl|usdz|3mf|zip|ply|splat|spz)$/.test(ext) ? ext : "";
}

let libraryTransfers = 0;
function isLibrarySaving() { return libraryTransfers > 0; }

async function saveToLibrary(entry,asset,auto) {
  const platform = entry.provider === "hy" ? "hy3d" : "tripo";
  const prefix = $(platform === "hy3d" ? "prefix" : "trPrefix").value.trim() || platform;
  const clean = prefix.replace(/[<>:"/\\|?*\u0000-\u001f]/g,"_").replace(/^[. ]+/,"");
  const base = Array.from(clean).slice(0,42).join("") || platform;
  const name = base+"-"+entry.id.slice(0,36)+"."+libraryExtension(asset);
  libraryTransfers++;
  try {
    const data = await libraryRequest("save",{url:asset.url,name,platform,task:entry.id,auto});
    if (!data.skipped) $("libraryPanel").dispatchEvent(new Event("library-saved"));
    if (data.item?.id) window.studioDesk?.saved(entry,data.item,auto);
    return data;
  } finally {
    libraryTransfers--;
  }
}

// Only newly received assets reach this hook. The service owns the user's
// auto-save preference and deduplicates repeated queries and signed URLs.
async function archiveResult(entry) {
  if (location.protocol === "file:" || entry.expired || !entry.assets) return;
  function notify(message) {
    $("historyMessage").textContent = message;
    const hy = entry.provider === "hy";
    if ($(hy ? "job" : "trJob").value.trim() === entry.id)
      $(hy ? "hyArchive" : "trArchive").textContent = message;
  }
  for (const asset of entry.assets) {
    if (libraryExtension(asset) !== "glb") continue;
    try {
      const result = await saveToLibrary(entry,asset,true);
      if (!result.skipped) notify((result.duplicate ? "已在模型库中 · " : "已自动入库 · ")+result.item.name);
    } catch (error) {
      notify("自动入库失败。"+error.message);
      window.studioDesk?.status("自动入库失败。"+error.message,true);
    }
  }
}

function addLibraryActions(parent,entry,asset) {
  const extension = libraryExtension(asset);
  if (!extension || location.protocol === "file:") return;
  const save = document.createElement("button");
  const notice = document.createElement("small");
  notice.setAttribute("role","status");
  notice.hidden = true;
  save.type = "button";
  save.textContent = "入库 "+extension.toUpperCase();
  save.onclick = async () => {
    notice.hidden = true;
    save.disabled = true;
    save.textContent = "正在入库…";
    try {
      const result = await saveToLibrary(entry,asset,false);
      save.textContent = "查看模型库";
      save.title = result.item.name;
      save.onclick = () => { save.closest("dialog")?.close(); $("showLibrary").click(); };
    } catch (error) {
      save.textContent = "重试入库 "+extension.toUpperCase();
      notice.hidden = false;
      notice.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  };
  parent.append(save,notice);
}

function initLibrary() {
  const panel = $("libraryPanel");
  panel.innerHTML = `
  <style>
  #libraryPanel .lib-line{justify-content:space-between}
  #libPath,#libMeta,#libFileTitle,#libSceneNote{overflow-wrap:anywhere}
  .lib-columns{display:grid;grid-template-columns:minmax(245px,1fr) minmax(0,2.2fr);gap:20px;align-items:start}
  #libList{max-height:510px;overflow:auto;display:grid;gap:6px}
  #libList button{min-width:0;display:grid;text-align:left;overflow-wrap:anywhere;background:var(--paper);border-color:var(--line)}
  #libList button[aria-pressed=true]{border-color:var(--deep);background:var(--mint)}
  #libList small{font-weight:400}
  #libScene{background:linear-gradient(#e5edeb,#f2f6f4);border-radius:12px;position:relative;height:clamp(280px,43vw,490px);overflow:hidden}
  #libScene canvas{display:block;width:100%;height:100%}
  #libSceneNote{position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:20px;color:var(--muted)}
  #libFileTitle{margin:0;font-size:18px}#libName{flex:1;min-width:120px}
  #libDisplay{width:auto;padding:8px}
  @media(max-width:750px){.lib-columns{grid-template-columns:minmax(0,1fr);gap:0}#libList{max-height:182px}}
  </style>
  <section class="card stack">
    <div class="actions lib-line">
      <h2 style="margin:0">本地模型库</h2>
      <div class="actions">
        <button type="button" id="libBrowse">选择文件夹</button>
        <button type="button" id="libRefresh">刷新</button>
      </div>
    </div>
    <div id="libPath" class="sub"></div>
    <label class="check"><input type="checkbox" id="libAuto">自动保存任务返回的 GLB 文件</label>
    <p class="sub">其他模型格式可从任务结果或历史产物中手动入库。切换目录不会移动原文件。</p>
    <div id="libStatus" role="status" class="message" hidden></div>
  </section>
  <div class="lib-columns">
    <section class="card stack">
      <strong id="libCount">文件</strong>
      <input id="libSearch" type="search" aria-label="搜索模型" placeholder="搜索文件名或任务 ID">
      <div id="libList" aria-label="本地文件"></div>
    </section>
    <section class="card stack" id="libDetails" hidden>
      <div class="actions lib-line">
        <h3 id="libFileTitle"></h3>
        <div class="actions">
          <button type="button" id="libOpen">在主视图打开</button>
          <button type="button" id="libPrev">上一个</button>
          <button type="button" id="libNext">下一个</button>
        </div>
      </div>
      <small id="libMeta"></small>
      <form class="actions" id="libRename">
        <input id="libName" aria-label="新文件名" required autocomplete="off" spellcheck="false">
        <span id="libExt"></span><button type="submit" class="primary">重命名</button>
      </form>
      <div id="libScene"><div id="libSceneNote" role="status"></div></div>
      <div id="libViewerTools" class="actions lib-line" hidden>
        <div class="actions">
          <select id="libDisplay" aria-label="显示模式">
            <option value="original">原始材质</option><option value="white">白模</option><option value="wire">线框</option>
          </select>
          <button type="button" id="libReset">重置视角</button>
        </div>
        <small id="libFaces"></small>
      </div>
      <small id="libHint">拖动旋转，滚轮缩放，右键拖动平移。首次预览需联网下载查看器组件。</small>
    </section>
  </div>`;
  const list = $("libList");
  const auto = $("libAuto");
  const search = $("libSearch");
  const name = $("libName");
  const status = $("libStatus");
  const controls = [auto,$("libBrowse"),$("libRefresh"),$("libRename").querySelector("button")];
  const labels = {hy3d:"混元",tripo:"Tripo",local:"本地"};
  const size = bytes => bytes >= 1048576 ? (bytes/1048576).toFixed(1)+" MB" : Math.ceil(bytes/1024)+" KB";
  const viewer = createModelViewer();
  let items = [],filtered = [],current = null;
  let folder,loading = false,queued = false;

  function select(item,renamed = false) {
    const index = filtered.indexOf(item);
    $("libPrev").disabled = index <= 0;
    $("libNext").disabled = index < 0 || index >= filtered.length-1;
    $("libDetails").hidden = !item;
    for (const button of list.children) button.setAttribute("aria-pressed",String(button.dataset.id === item?.id));
    if (!item) {
      current = null;
      viewer.show(null);
      return;
    }
    const same = current && item.id === current.id && item.name === current.name &&
      item.size === current.size && item.modified === current.modified;
    current = item;
    if (same && !renamed) return;
    const dot = item.name.lastIndexOf(".");
    $("libFileTitle").textContent = item.name;
    $("libMeta").textContent = [labels[item.platform],size(item.size),new Date(item.modified*1000).toLocaleString(),
      item.task && "任务 "+item.task].filter(Boolean).join(" · ");
    name.value = item.name.slice(0,dot);
    $("libExt").textContent = item.name.slice(dot);
    $("libOpen").disabled = !/\.glb$/i.test(item.name);
    $("libOpen").onclick = () => window.studioDesk.openModel(item);
    if (!renamed) viewer.show(item);
  }

  function render(preferred = current,renamed = false) {
    const query = search.value.trim().toLowerCase();
    filtered = items.filter(item => (item.name+" "+item.task).toLowerCase().includes(query));
    $("libCount").textContent = query ? "找到 "+filtered.length+" 个文件" : "共 "+items.length+" 个文件";
    list.replaceChildren();
    for (const item of filtered) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.id = item.id;
      button.textContent = item.name;
      const info = document.createElement("small");
      info.textContent = labels[item.platform]+" · "+size(item.size);
      button.append(info);
      button.onclick = () => select(item);
      list.append(button);
    }
    if (!filtered.length) list.textContent = query ? "没有匹配的文件。" : "暂无模型，请选择已有模型的文件夹或从历史产物入库。";
    select(filtered.find(item => item.id === preferred?.id) || filtered[0],renamed);
  }

  async function update(action = "status",body = {}) {
    if (loading) {
      if (action === "status") queued = true;
      return;
    }
    loading = true;
    controls.forEach(control => control.disabled = true);
    status.hidden = true;
    try {
      const data = await libraryRequest(action,body);
      if (data.cancelled) return;
      if (data.folder !== folder) {
        folder = data.folder;
        search.value = "";
        current = null;
      }
      $("libPath").textContent = folder || "请选择保存模型的文件夹。";
      auto.checked = data.auto;
      items = data.items;
      const renamed = action === "rename" && current?.id === body.id && items.find(item => item.name === body.name);
      window.studioDesk?.library(items,renamed && body.id,renamed);
      if (renamed) search.value = "";
      render(renamed || current,!!renamed);
      if (!data.available) throw new Error("目录不可用，请重新选择文件夹。");
    } catch (error) {
      if (action === "settings") auto.checked = !body.auto;
      status.hidden = false;
      status.classList.add("error");
      status.textContent = error.message;
    } finally {
      loading = false;
      controls.forEach(control => control.disabled = false);
      if (queued) {
        queued = false;
        update();
      }
    }
  }

  function step(delta) {
    select(filtered[filtered.indexOf(current)+delta]);
    list.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:"nearest"});
  }

  $("libPrev").onclick = () => step(-1);
  $("libNext").onclick = () => step(1);
  $("libBrowse").onclick = () => update("browse");
  $("libRefresh").onclick = () => update();
  auto.onchange = () => update("settings",{auto:auto.checked});
  $("libRename").onsubmit = event => {
    event.preventDefault();
    if (!current || !name.value.trim()) return;
    const value = name.value.trim()+$("libExt").textContent;
    if (value !== current.name) update("rename",{id:current.id,name:value});
  };
  search.oninput = () => render();
  panel.addEventListener("studio-open",() => update());
  panel.addEventListener("library-saved",() => { if (!panel.hidden) update(); });
}

// GLB files may contain absolute or relative links. Accept only embedded bytes,
// including loader-generated blob URLs for textures stored in buffer views.
function validateEmbeddedGLB(bytes) {
  const header = new DataView(bytes);
  if (bytes.byteLength < 20 || header.getUint32(0,true) !== 0x46546c67 ||
      header.getUint32(4,true) !== 2 || header.getUint32(8,true) !== bytes.byteLength ||
      header.getUint32(16,true) !== 0x4e4f534a) throw new Error("文件不是有效的 GLB 2.0 模型。");
  const json = new TextDecoder().decode(new Uint8Array(bytes,20,header.getUint32(12,true)));
  return JSON.parse(json,(key,value) => {
    if (key === "uri" && !/^data:(application\/(octet-stream|gltf-buffer)|image\/(png|jpeg|webp|avif));base64,/i.test(value))
      throw new Error("已阻止加载外部资源。请使用贴图和几何数据均已嵌入的 GLB 文件。");
    return value;
  });
}

function releaseModel(model) {
  if (!model) return;
  const textures = new Set();
  model.traverse(node => {
    node.geometry?.dispose();
    node.skeleton?.dispose();
    for (const material of [node.material].flat()) {
      if (!material) continue;
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
      material.dispose();
    }
  });
  for (const texture of textures) {
    texture.dispose();
    texture.image?.close?.();
  }
}

function createModelViewer(prefix="lib") {
  const $ = id => document.getElementById(id.replace(/^lib/,prefix));
  const container = $("libScene");
  const note = $("libSceneNote");
  const tools = $("libViewerTools");
  const display = $("libDisplay");
  let active,viewport;

  function start(T,OrbitControls) {
    const renderer = new T.WebGLRenderer({antialias:true,alpha:true});
    renderer.setPixelRatio(Math.min(devicePixelRatio,2));
    const camera = new T.PerspectiveCamera(40,1,.01,1000);
    const scene = new T.Scene();
    const controls = new OrbitControls(camera,renderer.domElement);
    const white = new T.MeshStandardMaterial({color:0xf7f7f7,side:T.DoubleSide});
    const wire = new T.MeshBasicMaterial({color:0x63efb6,wireframe:true});
    const sunlight = new T.DirectionalLight(0xfff8ef,2.4);
    sunlight.position.set(4,6,5);
    const rim = new T.DirectionalLight(0xe2f2ff,1.9);
    rim.position.set(-4,3,-4);
    const sky = new T.HemisphereLight(0xffffff,0xd2dce0,1.9);
    scene.add(sky,sunlight,rim);
    // Only the small built-in sample needs a shadow pass.
    let floor;
    function lighting(sample) {
      if (sample && !floor) {
        renderer.shadowMap.type = T.PCFSoftShadowMap;
        sunlight.shadow.mapSize.set(1024,1024);
        sunlight.shadow.normalBias = .018;
        sunlight.shadow.bias = -.0004;
        floor = new T.Mesh(new T.PlaneGeometry(16,16),new T.ShadowMaterial({opacity:.43}));
        floor.rotation.x = -Math.PI/2;
        floor.receiveShadow = true;
        scene.add(floor);
      }
      sunlight.position.set(4,sample ? 9 : 6,5);
      sky.intensity = sample ? .86 : 1.9;
      sunlight.castShadow = renderer.shadowMap.enabled = sample;
    }
    let model,bounds,fit = 1.12;
    function draw() {
      if (!model || !container.clientWidth) return;
      if (floor) floor.visible = renderer.shadowMap.enabled && !scene.overrideMaterial;
      renderer.render(scene,camera);
      if (prefix === "stage") {
        const rotation = camera.quaternion.clone().invert();
        const axes = document.querySelectorAll("#axes i");
        for (let i=0;i<3;i++) {
          const v = new T.Vector3().setComponent(i,1).applyQuaternion(rotation);
          const el = axes[i];
          const x = v.x*26, y = -v.y*26;
          el.style.transform = "translate("+x+"px,"+y+"px)";
          el.style.zIndex = Math.round(10+v.z*10);
          el.style.setProperty("--length",Math.hypot(x,y)+"px");
          el.style.setProperty("--angle",Math.atan2(x,-y)+"rad");
        }
      }
    }
    function resize() {
      const w = container.clientWidth, h = container.clientHeight;
      if (!w || !h) return;
      const oldAspect = camera.aspect;
      renderer.setSize(w,h,false);
      camera.aspect = w/h;
      if (model && oldAspect !== camera.aspect) {
        const factor = Math.min(oldAspect,1)/Math.min(camera.aspect,1);
        camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target);
      }
      camera.updateProjectionMatrix();
      draw();
    }
    function reset() {
      if (!bounds) return;
      const {center,radius} = bounds;
      const angle = Math.atan(Math.tan(camera.fov*Math.PI/360)*Math.min(camera.aspect,1));
      const distance = fit*radius/Math.sin(angle);
      camera.near = radius/1000;
      camera.far = 100*radius;
      camera.updateProjectionMatrix();
      controls.minDistance = radius/20;
      controls.maxDistance = radius*50;
      controls.target.copy(center);
      camera.position.set(.44,.19,1).setLength(distance).add(center);
      controls.update();
      draw();
    }
    // OrbitControls r160 divides wheel deltas by an integer pixel ratio.
    // At browser zoom below 100% that can be zero. Consume wheel events
    // before its listener, keeping touch, rotation and pan in OrbitControls.
    renderer.domElement.addEventListener("wheel",event => {
      if (!model || !controls.enabled || !controls.enableZoom) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const delta = event.deltaY;
      if (!Number.isFinite(delta) || !delta) return;
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 3 :
        event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 1 : 100;
      const steps = Math.max(-1,Math.min(1,delta/unit));
      const distance = controls.getDistance() * Math.pow(1.03,steps);
      const next = Math.max(controls.minDistance,Math.min(controls.maxDistance,distance));
      camera.position.sub(controls.target).setLength(next).add(controls.target);
      controls.update();
    },{capture:true,passive:false});
    controls.addEventListener("change",draw);
    $("libReset").onclick = reset;
    display.onchange = () => {
      scene.overrideMaterial = {white,wire}[display.value] || null;
      draw();
    };
    new ResizeObserver(resize).observe(container);
    renderer.domElement.setAttribute("aria-label","GLB 模型预览");
    container.prepend(renderer.domElement);
    return {
      clear() {
        if (model) {
          scene.remove(model);
          releaseModel(model);
          model = bounds = null;
          renderer.renderLists.dispose();
          renderer.clear();
        }
      },
      set(object,sample) {
        const sphere = new T.Box3().setFromObject(object).getBoundingSphere(new T.Sphere());
        if (!Number.isFinite(sphere.radius) || sphere.radius <= 0) throw new Error("模型没有可显示的几何数据。");
        lighting(sample);
        fit = sample ? .9 : 1.12;
        let faces = 0, vertices = 0;
        object.traverse(node => {
          if (!node.isMesh) return;
          vertices += node.geometry.attributes.position.count * (node.isInstancedMesh ? node.count : 1);
          faces += Math.floor((node.geometry.index || node.geometry.attributes.position).count/3)
            * (node.isInstancedMesh ? node.count : 1);
        });
        $("libFaces").textContent = prefix === "stage"
          ? "面数    "+faces.toLocaleString()+"\n顶点    "+vertices.toLocaleString()
          : faces.toLocaleString()+" 个三角面";
        resize();
        model = object;
        bounds = sphere;
        scene.add(object);
        reset();
      }
    };
  }

  async function show(item) {
    active?.abort();
    viewport?.clear();
    $("libFaces").textContent = "";
    note.hidden = false;
    tools.hidden = true;
    $("libHint").hidden = !item || !item.sample && !/\.glb$/i.test(item.name);
    if ($("libHint").hidden) {
      note.textContent = "当前仅支持预览 GLB 文件。此文件仍可在上方重命名。";
      return;
    }
    const request = new AbortController();
    const {signal} = request;
    active = request;
    note.textContent = "正在加载模型查看器…";
    let object,draco;
    try {
      const [T,{OrbitControls},{GLTFLoader}] = await Promise.all([
        import("three"),import("/viewer/addons/controls/OrbitControls.js"),import("/viewer/addons/loaders/GLTFLoader.js")
      ]).catch(() => { throw new Error("未能加载查看器组件。请检查网络并刷新页面后重试。"); });
      if (signal.aborted) return;
      if (!viewport) {
        try { viewport = start(T,OrbitControls); }
        catch { throw new Error("无法初始化 WebGL。请检查浏览器的硬件加速设置。"); }
      }
      if (item.sample) {
        object = createLion(T);
      } else {
        note.textContent = "正在读取 GLB 文件…";
        const response = await fetch("/library/file/"+encodeURIComponent(item.id),{signal,redirect:"error",mode:"same-origin"});
        if (!response.ok) throw new Error("文件不可用。请刷新模型库。");
        const bytes = await response.arrayBuffer();
        const {extensionsUsed = []} = validateEmbeddedGLB(bytes);
        const manager = new T.LoadingManager();
        manager.setURLModifier(url => {
          if (/^(blob:|data:)/i.test(url)) return url;
          throw new Error("已阻止加载外部资源。");
        });
        const loader = new GLTFLoader(manager);
        if (extensionsUsed.includes("KHR_draco_mesh_compression")) {
          const {DRACOLoader} = await import("/viewer/addons/loaders/DRACOLoader.js");
          draco = new DRACOLoader().setDecoderPath("/viewer/addons/libs/draco/gltf/").setWorkerLimit(2);
          loader.setDRACOLoader(draco);
        }
        if (extensionsUsed.includes("EXT_meshopt_compression")) {
          const {MeshoptDecoder} = await import("/viewer/addons/libs/meshopt_decoder.module.js");
          loader.setMeshoptDecoder(MeshoptDecoder);
        }
        if (signal.aborted) return;
        const gltf = await loader.parseAsync(bytes,"");
        object = gltf.scene;
        if (signal.aborted) return;
      }
      viewport.set(object,!!item.sample);
      object = null;
      note.hidden = true;
      tools.hidden = false;
    } catch (error) {
      if (signal.aborted) return;
      note.textContent = "预览失败。"+error.message;
    } finally {
      draco?.dispose();
      if (object) releaseModel(object);
    }
  }
  return {show};
}

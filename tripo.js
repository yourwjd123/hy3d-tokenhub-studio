"use strict";

const TRIPO_DOCS = "https://developers.tripo3d.com/zh/docs/";
const TRIPO_VIEWS = {front:"正面", left:"左侧", back:"背面", right:"右侧"};
const TRIPO_TEXTURES = {none:"无贴图", standard:"标准贴图", fast:"快速贴图", detailed:"高清贴图", extreme:"8K 超清贴图"};
const TRIPO_MODELS = {
  "v3.5-20261108": {name:"H3.5", geometry:true, parts:true, max:[2000000,5000000]},
  "v3.1-20260211": {name:"H3.1", geometry:true, parts:true, quad:true, low:true, max:[1500000,2000000]},
  "v3.0-20250812": {name:"H3.0", geometry:true, parts:true, quad:true, low:true, max:[1000000,2000000]},
  "P2-20260801": {name:"P2", quad:true, max:[50000,50000]},
  "P1-20260311": {name:"P1", max:[20000,20000]}
};
const TRIPO_IMAGE_MODELS = {
  seedream_v5:"Seedream V5", seedream_v4:"Seedream V4",
  banana:"Banana", banana2:"Banana 2", banana_pro:"Banana Pro",
  chat_image_2:"Chat Image 2", "chat_image_2.5_flare":"Chat Image 2.5 Flare",
  "chat_image_2.5_sunburst":"Chat Image 2.5 Sunburst"
};
const TRIPO_CONVERT_ADVANCED = [
  "quad", "face_limit", "flatten_bottom", "flatten_bottom_threshold", "texture_size",
  "texture_format", "pivot_to_center_bottom", "scale_factor"
];
const TRIPO_CONVERT_DEFAULTS = {
  quad:false, face_limit:null, flatten_bottom:false, flatten_bottom_threshold:.01,
  texture_size:4096, texture_format:"JPEG", pivot_to_center_bottom:false, scale_factor:1
};
const TRIPO_RIG_TYPES = {
  biped:"双足人形", quadruped:"四足", hexapod:"六足", octopod:"八足",
  avian:"鸟类", serpentine:"蛇形", aquatic:"水生", others:"其他"
};

function trSelect(id, label, options, value, help) {
  return {id,label,options,value:value ?? Object.keys(options)[0],help,type:"select"};
}
function trCheck(id,label,value=false,help) {
  return {id,label,value,help,type:"checkbox"};
}
function trField(id,label,type="text",value="",help) {
  return {id,label,type,value,help};
}

const TRIPO_PROMPT = trField("prompt","文字描述","textarea","","描述主体、姿势、服装或要做的修改。");
const TRIPO_PARTS = trField("part_names","部件名称","text","","可选，多个名称用逗号或换行分隔。");
const TRIPO_FACE = trField("face_limit","面数上限","number","","限制输出网格面数，留空让服务自动选择。");
const TRIPO_PBR = trCheck("pbr","PBR 材质",true,"生成颜色、金属度、粗糙度和法线等材质贴图。");
const TRIPO_GEN_FIELDS = [
  trSelect("model","生成模型",Object.fromEntries(Object.entries(TRIPO_MODELS).map(([id, model]) => [id,model.name])),undefined,"H 系列侧重细节；P 系列侧重低面数和易编辑拓扑。"),
  trSelect("texture_quality","贴图档位",TRIPO_TEXTURES,"standard","影响表面纹理质量与费用。"),
  TRIPO_PBR,
  trSelect("geometry_quality","几何精度",{standard:"标准",detailed:"超清"},"standard","影响轮廓和网格细节。"),
  TRIPO_FACE,
  trCheck("quad","四边面网格",false,"便于手工编辑和后续变形。"),
  trCheck("smart_low_poly","智能低模",false,"减少面数并保留主要轮廓。"),
  trCheck("generate_parts","分部件生成",false,"生成可独立编辑的部件。启用时使用无贴图、三角面。"),
  trCheck("upscale","输入图超分",false,"在生成前提升低分辨率输入的分辨率，费用以接口结算为准。"),
  trField("model_seed","几何随机种子","number","","同一输入、模型和种子便于复现。"),
  trCheck("export_uv","展 UV",true,"生成模型的贴图坐标。")
];
const TRIPO_IMG_FIELDS = [
  trSelect("model","图像模型",TRIPO_IMAGE_MODELS,undefined,"Seedream 用于通用设计；Banana 和 Chat Image 提供不同编辑与质量档位。"),
  trSelect("size","图像分辨率",{ "0.5K":"0.5K","1K":"1K","2K":"2K","3K":"3K","4K":"4K"},"2K"),
  trSelect("quality","渲染质量",{low:"基础",medium:"中等",high:"高",xhigh:"超高",max:"最高"},"low"),
  trSelect("output_format","图片格式",{png:"PNG",jpeg:"JPEG"},"png"),
  trSelect("background","背景",{auto:"自动",opaque:"不透明",transparent:"透明"},"auto","透明背景需要 PNG。"),
  trSelect("template","模板",{"":"自由描述",t_pose:"T 形姿势",character_completion:"补全角色",variants:"设计变体",figure:"全身人物"},""),
  TRIPO_PROMPT
];
const TRIPO_OUTPUT_FORMAT = trSelect("out_format","输出格式",{glb:"GLB",fbx:"FBX"});
const TRIPO_ACTIONS = {
  "generation/text-to-model": ["生成 3D","文字转 3D","用文字描述生成一个可编辑的网格。","", [TRIPO_PROMPT,...TRIPO_GEN_FIELDS]],
  "generation/image-to-model": ["生成 3D","单图转 3D","从单张参考图推断完整模型。","image",TRIPO_GEN_FIELDS],
  "generation/multiview-to-model": ["生成 3D","多视图转 3D","正面必填，再选择至少一个侧面或背面。所有图片提交为同一个模型任务。","multi",[
    trSelect("view_source","多视图来源",{manual:"本地视图或图片链接",task:"复用 AI 多视图任务"}),...TRIPO_GEN_FIELDS]],
  "generation/image-to-splat": ["生成 3D","单图转 Gaussian Splat","生成用于实时渲染的 .splat 文件。编辑兵模请使用网格生成。","image",[]],
  "generation/text-to-image": ["图像与多视图","文字生成图像","生成角色概念图、道具设定或参考图。","",TRIPO_IMG_FIELDS],
  "generation/image-to-image": ["图像与多视图","参考图生成或编辑","按提示词编辑、迁移风格或使用姿势模板。","image",TRIPO_IMG_FIELDS],
  "generation/image-to-multiview": ["图像与多视图","AI 补多视图","从一张图推断新视角。已有三视图时，可直接在多视图转 3D 中免费手动裁切。","image",[]],
  "generation/edit-multiview": ["图像与多视图","编辑多视图","填写要修改的视角。按有编辑指令的视图数计费。","task",
    Object.entries(TRIPO_VIEWS).map(([id,label]) => trField(id,label+"编辑指令","textarea"))],
  "models/texture": ["模型后处理","重新贴图","为现有模型绘制新贴图；外部模型可用文字引导材质。","model",[
    trSelect("texture_quality","贴图档位",Object.fromEntries(Object.entries(TRIPO_TEXTURES).filter(([key]) => key!=="none")),"standard"),
    TRIPO_PBR, trField("texture_prompt","贴图引导","textarea","","例如轻微划痕的银色肩甲。")]],
  "models/convert": ["模型后处理","格式转换","导出兼容 Blender 等工具的格式。使用非默认面数、缩放或贴图尺寸等选项时按高级价。","model",[
    trSelect("format","导出格式",{OBJ:"OBJ",FBX:"FBX",GLTF:"GLTF",STL:"STL",USDZ:"USDZ","3MF":"3MF"}),
    trCheck("quad","四边面网格",false,"启用后强制使用 FBX。"),TRIPO_FACE,
    trCheck("flatten_bottom","展平底部"),trField("flatten_bottom_threshold","展平深度阈值","number",".01"),
    trField("texture_size","贴图尺寸（像素）","number","4096"),
    trSelect("texture_format","贴图格式",{JPEG:"JPEG",PNG:"PNG",WEBP:"WebP",BMP:"BMP",DPX:"DPX",HDR:"HDR",OPEN_EXR:"OpenEXR",TARGA:"TARGA",TIFF:"TIFF"}),
    trCheck("pivot_to_center_bottom","原点移至底部中心"),
    trSelect("scale_mode","缩放方式",{factor:"按倍率",height:"目标高度（米）",longest_side:"最长边（米）"},"factor"),
    trField("scale_factor","缩放倍率","number","1"),
    trField("scale_value","目标尺寸（米）","number","","100 毫米填 0.1。按目标尺寸转换使用高级价。"),
    trCheck("bake","烘焙基础贴图",true),
    trSelect("export_orientation","前向轴",{"+x":"+X","-x":"−X","+y":"+Y","-y":"−Y"}),
    trSelect("texture_packaging","FBX 贴图交付",{embedded:"内嵌",zip:"独立贴图 ZIP"}),
    trSelect("fbx_preset","FBX 预设",{blender:"Blender","3dsmax":"3ds Max",mixamo:"Mixamo",bake_scale:"烘焙缩放"})]],
  "mesh/decimate": ["模型后处理","重拓扑","减少面数并调整网格结构，v4.0 和 v3.0 可免费同时展 UV。v4.0 四边面最高 25,000。","model",[
    trSelect("model","算法",{"v4.0":"v4.0 最新","v3.0":"v3.0 高级","v2.0":"v2.0 智能","v1.0":"v1.0 基础"}),TRIPO_FACE,
    trCheck("quad","输出四边面"),trCheck("smart_uv","同时展 UV"),trCheck("bake","烘焙原贴图",true),TRIPO_PARTS]],
  "mesh/uv": ["模型后处理","智能 UV","重新展开 UV。源模型需在 80,000 个等效三角面以内。","model",[trCheck("bake","烘焙已有贴图",true)]],
  "mesh/segment": ["模型后处理","网格分割","把现有模型按语义拆成可编辑的部件。","model",[
    trSelect("segmentation_granularity","粒度",{balanced:"均衡",simple:"简洁",detailed:"细致"}),trCheck("split_by_connectivity","按连通域拆分",true)]],
  "mesh/smartsegment": ["模型后处理","智能分割","对图片或 GLB 执行包含自动建模的分割流程。","smart",[
    trSelect("seg_type","输入类型",{image:"图片",model:"GLB 模型"}),trSelect("granularity","粒度",{medium:"均衡",coarse:"粗略",fine:"细致"}),
    trField("hint","识别提示","textarea","","例如头、身体、武器和肩甲。")]],
  "mesh/complete": ["模型后处理","部件补全","接收网格分割任务 ID，对分割部件重建缺失几何或快速封口。","task",[
    trSelect("completion_mode","补全方式",{ai_completion:"AI 几何补全",quick_cap:"快速封口"}),TRIPO_PARTS]],
  "animations/rig-check": ["动画","绑骨前检查","检查是否可自动绑骨，并返回推荐骨架类型。","model",[]],
  "animations/rig": ["动画","自动绑骨","为模型生成 Tripo 骨架。用于战锤 3 时仍需适配目标游戏骨架。","model",[
    trSelect("model","绑骨版本",{"v3.0-20260909":"v3.0（推荐）","v2.5-20260210":"v2.5","v1.0-20240301":"v1.0（仅双足）"}),
    trSelect("rig_type","骨架类型",TRIPO_RIG_TYPES),
    trSelect("spec","双足骨骼规范",{tripo:"Tripo",mixamo:"Mixamo",actorcore:"ActorCore",unity:"Unity",unreal:"Unreal",vrm:"VRM"}),TRIPO_OUTPUT_FORMAT]],
  "animations/retarget": ["动画","动画重定向","把预设动作应用到已绑骨的任务。每次最多 5 个动作，按动作数计费。","task",[
    trField("animations","动作标识符","textarea","preset:idle","可用逗号或换行分隔。例如 v3.0 双足使用 preset:idle、preset:walk、preset:run；四足使用 preset:quadruped:walk。"),TRIPO_OUTPUT_FORMAT]]
};

const trCreditsToCents = credits => Math.round(credits * pricing.tripo.centPerCredit);
const trMoney = credits => yuan(trCreditsToCents(credits));
const trSplit = text => text.trim().split(/[\s,，]+/).filter(Boolean);
const trMeshGen = action => action.endsWith("-to-model");
const trImageGen = action => action === "generation/text-to-image" || action === "generation/image-to-image";

function trImageSize(model) {
  if (model === "seedream_v5") return ["2K","3K"];
  if (model === "seedream_v4") return ["2K","4K"];
  if (model === "banana") return ["1K"];
  if (model === "banana2") return ["0.5K","1K","2K","4K"];
  return ["1K","2K","4K"];
}
function trImageQuality(model) {
  if (model.startsWith("chat_image_2.5")) return ["low","medium","high","xhigh","max"];
  return model === "chat_image_2" ? ["low","medium","high"] : ["low"];
}
function trImageCredits({model,size,quality}) {
  const rate = pricing.tripo.images[model][size];
  return typeof rate === "number" ? rate : rate[quality];
}
function trConvertOptions(values) {
  const options = {};
  for (const key of TRIPO_CONVERT_ADVANCED) {
    if (key === "scale_factor" && ["height","longest_side"].includes(values.scale_mode)) {
      options.scale_mode = values.scale_mode;
      options.scale_value = Number(values.scale_value);
      continue;
    }
    if (key === "flatten_bottom_threshold" && !values.flatten_bottom) continue;
    const defaultValue = TRIPO_CONVERT_DEFAULTS[key];
    const value = typeof defaultValue === "number" || key === "face_limit"
      ? (values[key] === "" ? defaultValue : Number(values[key])) : values[key];
    if (value !== defaultValue) options[key] = value;
  }
  return options;
}
function trPrice(action,v) {
  const rates = pricing.tripo;
  if (trMeshGen(action)) {
    const model = rates.models[v.model];
    const source = action === "generation/text-to-model" ? "text" :
      action === "generation/image-to-model" ? "image" : "multiview";
    const lines = [[TRIPO_MODELS[v.model].name+" 基础",model[source]]];
    if (v.texture_quality !== "none") lines.push([TRIPO_TEXTURES[v.texture_quality],rates.texture[v.texture_quality]]);
    if (v.geometry_quality === "detailed") lines.push(["超清几何",model.geometry]);
    if (v.quad) lines.push(["四边面网格",model.quad]);
    if (v.smart_low_poly) lines.push(["智能低模",model.low]);
    if (v.generate_parts) lines.push(["分部件生成",model.parts]);
    if (v.upscale) lines.push(["输入超分（H3.5）",model.upscale]);
    return lines;
  }
  if (trImageGen(action)) return [[TRIPO_IMAGE_MODELS[v.model]+" · "+v.size,trImageCredits(v)]];
  switch (action) {
    case "generation/image-to-splat": return [["Gaussian Splat",rates.splat]];
    case "generation/image-to-multiview": return [["AI 补多视图",rates.multiview]];
    case "generation/edit-multiview": {
      const count = Object.keys(TRIPO_VIEWS).filter(view => v[view].trim()).length;
      return count ? [[count+" 张编辑图 × "+trMoney(rates.editPerView),count*rates.editPerView]] : [];
    }
    case "models/texture": return [[TRIPO_TEXTURES[v.texture_quality],rates.texture[v.texture_quality]]];
    case "models/convert": return Object.keys(trConvertOptions(v)).length
      ? [["高级转换",rates.convert.advanced]] : [["基础转换",rates.convert.basic]];
    case "mesh/decimate": return [["重拓扑 "+v.model,rates.decimate[v.model]],
      ...(v.quad && rates.decimateQuad[v.model] ? [["四边面",rates.decimateQuad[v.model]]] : [])];
    case "mesh/uv": return [["智能 UV",rates.uv]];
    case "mesh/segment": return [["网格分割",rates.segment]];
    case "mesh/smartsegment": return [[v.seg_type === "image" ? "图片智能分割" : "模型智能分割",rates.smartSegment[v.seg_type]]];
    case "mesh/complete": return [[v.completion_mode === "quick_cap" ? "快速封口" : "AI 几何补全",rates.complete[v.completion_mode]]];
    case "animations/rig-check": return [["绑骨前检查",rates.rigCheck]];
    case "animations/rig": return [["自动绑骨",rates.rig[v.model]]];
    case "animations/retarget": {
      const count = trSplit(v.animations).length;
      return count && count <= 5 ? [[count+" 个动作 × "+trMoney(rates.retargetPerMotion),count*rates.retargetPerMotion]] : [];
    }
    default: return [];
  }
}

function trFaceRange(v) {
  if (v.smart_low_poly) return [500,v.quad ? 10000 : 20000];
  if (v.model === "P2-20260801") return [48,v.quad ? 25000 : 50000];
  if (v.model === "P1-20260311") return [50,20000];
  return [1,v.quad ? 150000 : TRIPO_MODELS[v.model].max[v.geometry_quality === "detailed" ? 1 : 0]];
}

function trNumber(value, min, max, label, integer = true) {
  const result = Number(value);
  if (value === "" || !Number.isFinite(result) || result < min || result > max ||
      (integer && !Number.isSafeInteger(result))) {
    throw new Error(`${label}须在 ${min}–${max} 范围内${integer ? "且为整数" : ""}。`);
  }
  return result;
}

function trImagePayload(action,v) {
  let size = v.size;
  if (v.model === "banana") size = "1024x1024";
  if (v.model.startsWith("chat_image")) {
    size = {"1K":"1024x1024","2K":"2048x2048","4K":"3840x2160"}[v.size];
  }
  const body = {model:v.model,size,output_format:v.output_format};
  if (v.prompt.trim()) body.prompt = v.prompt.trim();
  if (v.template) body.template = v.template;
  if (!body.prompt && (action === "generation/text-to-image" || !body.template)) {
    throw new Error("请填写文字描述。");
  }
  if (v.model.startsWith("chat_image")) body.quality = v.quality;
  if (v.model.startsWith("chat_image_2.5")) body.background = v.background;
  return body;
}

function trPayload(action,v) {
  if (trMeshGen(action)) {
    const model = TRIPO_MODELS[v.model];
    const body = {model:v.model,texture:v.texture_quality !== "none",pbr:v.pbr,export_uv:v.export_uv};
    if (body.texture) body.texture_quality = v.texture_quality;
    if (model.geometry != null) body.geometry_quality = v.geometry_quality;
    if (v.quad) body.quad = true;
    if (v.smart_low_poly) body.smart_low_poly = true;
    if (v.generate_parts) body.generate_parts = true;
    if (v.upscale) body.upscale = true;
    if (v.model_seed !== "") body.model_seed = trNumber(v.model_seed,0,2147483647,"随机种子");
    if (v.face_limit !== "") {
      const [min,max] = trFaceRange(v);
      body.face_limit = trNumber(v.face_limit,min,max,"面数上限");
    }
    if (action === "generation/text-to-model") {
      if (!v.prompt.trim()) throw new Error("请填写文字描述。");
      body.prompt = v.prompt.trim();
    }
    return body;
  }
  if (trImageGen(action)) return trImagePayload(action,v);
  switch (action) {
    case "generation/edit-multiview": {
      const prompts = Object.keys(TRIPO_VIEWS).filter(view => v[view].trim()).map(view => ({view,prompt:v[view].trim()}));
      if (!prompts.length) throw new Error("请为至少一个视角填写编辑指令。");
      return {prompts};
    }
    case "models/texture": {
      const body = {texture_quality:v.texture_quality,pbr:v.pbr};
      if (v.texture_prompt.trim()) body.texture_prompt = {text:v.texture_prompt.trim()};
      return body;
    }
    case "models/convert": {
      if (v.face_limit !== "") trNumber(v.face_limit,1,5000000,"面数上限");
      if (v.texture_size !== "") trNumber(v.texture_size,1,16384,"贴图尺寸");
      if (v.flatten_bottom && v.flatten_bottom_threshold !== "") trNumber(v.flatten_bottom_threshold,0,1,"展平深度阈值",false);
      if (["height","longest_side"].includes(v.scale_mode)) {
        if (v.format === "OBJ") throw new Error("OBJ 仅支持按倍率缩放。");
        if (v.format === "FBX" && !["blender","bake_scale"].includes(v.fbx_preset))
          throw new Error("按尺寸导出 FBX 请选择 Blender 或烘焙缩放。");
        trNumber(v.scale_value,.001,["STL","3MF"].includes(v.format)?10:1000,"目标尺寸（米）",false);
      } else if (v.scale_factor !== "") trNumber(v.scale_factor,.000001,1000000,"缩放倍率",false);
      return {format:v.format,bake:v.bake,export_orientation:v.export_orientation,...trConvertOptions(v),
        ...(v.format === "FBX" ? {texture_packaging:v.texture_packaging,fbx_preset:v.fbx_preset} : {})};
    }
    case "mesh/decimate": {
      const body = {model:v.model,quad:v.quad};
      const basic = v.model === "v1.0";
      const max = basic ? (v.quad ? 150000 : 2000000) :
        !v.quad ? 20000 : v.model === "v4.0" ? 25000 : 10000;
      if (basic || v.face_limit !== "")
        body.face_limit = trNumber(v.face_limit,basic ? 1 : 500,max,"面数上限");
      if (["v4.0","v3.0"].includes(v.model)) body.smart_uv = v.smart_uv;
      if (v.model !== "v1.0") {
        body.bake = v.bake;
        if (trSplit(v.part_names).length) body.part_names = trSplit(v.part_names);
      }
      return body;
    }
    case "mesh/uv": return {bake:v.bake};
    case "mesh/segment": return {segmentation_granularity:v.segmentation_granularity,split_by_connectivity:v.split_by_connectivity};
    case "mesh/smartsegment": return {
      seg_type:v.seg_type, granularity:v.granularity,
      ...(v.hint.trim() ? {hint:v.hint.trim()} : {}),
      ...(v.seg_type === "model" ? {transform:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]} : {})
    };
    case "mesh/complete": return {completion_mode:v.completion_mode,
      ...(trSplit(v.part_names).length ? {part_names:trSplit(v.part_names)} : {})};
    case "animations/rig": return {model:v.model,rig_type:v.rig_type,out_format:v.out_format,
      ...(v.rig_type === "biped" ? {spec:v.spec} : {})};
    case "animations/retarget": {
      const animations = trSplit(v.animations);
      if (!animations.length || animations.length > 5 || new Set(animations).size !== animations.length ||
          animations.some(name => !/^preset:[a-z0-9_:-]+$/i.test(name))) {
        throw new Error("请输入 1–5 个不重复的有效预设动作标识符。");
      }
      return {animations,out_format:v.out_format};
    }
    default: return {};
  }
}

function initTripo() {
  const defaultAction = "generation/multiview-to-model";
  const submissionPreview = initSubmissionPreview($("trSubmitPreview"));
  const valuesByAction = new Map();
  const controls = new Map();
  let action = defaultAction;
  let provider = "hy";
  let working = false;
  let pollTimer = 0;
  let polling = false;
  let pollingRevision = 0;
  let assets = [];
  let quote = null;
  const sourceLinks = {};
  const linkInputs = {};
  const submittedTasks = new Map();
  let checking = false;
  const fileProtocol = location.protocol === "file:";

  function node(tag,text,cls) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }

  function addControl(field) {
    const label = node("label",null,field.type === "checkbox" ? "check" : "field");
    const input = node(field.type === "select" ? "select" : field.type === "textarea" ? "textarea" : "input");
    if (input.tagName === "INPUT") input.type = field.type;
    input.id = "tr-" + field.id;
    if (field.options) {
      for (const [value,name] of Object.entries(field.options)) input.add(new Option(name,value));
    }
    if (field.type === "checkbox") input.checked = field.value;
    else input.value = field.value;
    if (field.type === "textarea") input.maxLength = 4096;
    if (field.type === "number") input.step = "any";
    if (field.type === "text" || field.type === "url") input.maxLength = 4096;
    if (field.type === "file") input.accept = field.accept;
    input.addEventListener(field.type === "file" ? "change" : "input",() => refresh(field.id));
    if (field.type === "checkbox") label.append(input,field.label);
    else label.append(field.label,input);
    const wrapper = node("div",null,"stack");
    wrapper.append(label);
    if (field.help) wrapper.append(node("small",field.help));
    const isInput = ["source","source_file","views_task","view_source","prompt","seg_type"].includes(field.id) ||
      (action === "generation/edit-multiview" && Object.hasOwn(TRIPO_VIEWS,field.id));
    $(isInput ? "trInputFields" : "trFields").append(wrapper);
    controls.set(field.id,{input,wrapper,field});
  }

  function read(id) {
    const input = controls.get(id).input;
    return input.type === "checkbox" ? input.checked : input.value;
  }
  function put(id,value) {
    const input = controls.get(id).input;
    if (input.type === "checkbox") input.checked = value;
    else if (input.type !== "file") input.value = value;
  }
  function hide(id,hidden) {
    controls.get(id).wrapper.hidden = hidden;
  }
  function restrict(id, allowed) {
    const input = controls.get(id).input;
    for (const option of input.options) option.disabled = !allowed.includes(option.value);
    if (!allowed.includes(input.value)) input.value = allowed[0];
  }
  function sourceKind() {
    const kind = TRIPO_ACTIONS[action][3];
    return kind === "smart" ? read("seg_type") === "image" ? "image" : "glb" : kind;
  }
  function activeValues() {
    return Object.fromEntries(TRIPO_ACTIONS[action][4].map(field => [field.id,read(field.id)]));
  }
  function saveDraft() {
    valuesByAction.set(action,activeValues());
    if (controls.has("source") && read("source")) sourceLinks[action] = read("source");
    else delete sourceLinks[action];
  }

  function showAction(next, source, remember = true) {
    if (remember && controls.size) saveDraft();
    action = next;
    $("trAction").value = action;
    $("trDescription").textContent = TRIPO_ACTIONS[action][2];
    const slug = action.replace("/", "-");
    $("trDocs").href = TRIPO_DOCS + slug;
    $("trFields").replaceChildren();
    $("trInputFields").replaceChildren();
    controls.clear();
    for (const field of TRIPO_ACTIONS[action][4]) addControl(field);
    const kind = sourceKind();
    if (kind && kind !== "multi") {
      addControl(trField("source",kind === "task" ? "来源任务 ID" : "来源链接、任务 ID 或文件 token"));
      if (kind !== "task") addControl({...trField("source_file","或选择本地文件","file"),
        accept:kind === "image" ? "image/png,image/jpeg" : ".glb,.gltf,.obj,.fbx,.stl"});
    }
    for (const [id,value] of Object.entries(valuesByAction.get(action) || {})) put(id,value);
    if (controls.has("source")) put("source",source ?? sourceLinks[action] ?? "");
    if (kind === "multi") {
      addControl(trField("views_task","AI 多视图生成任务 ID","text","","复用 Tripo 的「AI 补多视图」结果。"));
      if (source) {
        put("view_source","task");
        put("views_task",source);
      }
    }
    refresh();
  }

  function generationConstraints(changed) {
    const modelId = read("model");
    const model = TRIPO_MODELS[modelId];
    $("trDocs").href = TRIPO_DOCS + action.replace("/", "-") + "/" + (modelId.startsWith("P") ? "p" : "standard");
    for (const [field,capability] of [["quad","quad"],["smart_low_poly","low"],["generate_parts","parts"]]) {
      const supported = model[capability] != null;
      hide(field,!supported);
      if (!supported) put(field,false);
    }
    hide("geometry_quality",model.geometry == null);
    if (model.geometry == null) put("geometry_quality","standard");
    const canUpscale = modelId === "v3.5-20261108" && action !== "generation/text-to-model";
    hide("upscale",!canUpscale);
    if (!canUpscale) put("upscale",false);
    if (read("generate_parts") &&
        ((changed === "texture_quality" && read("texture_quality") !== "none") ||
         ((changed === "quad" || changed === "smart_low_poly") && read(changed)))) {
      put("generate_parts",false);
    }
    if (read("generate_parts")) {
      put("texture_quality","none");
      put("quad",false);
      put("smart_low_poly",false);
    }
    const hasTexture = read("texture_quality") !== "none";
    if (changed === "texture_quality" && hasTexture && controls.get("pbr").wrapper.hidden) put("pbr",true);
    hide("pbr",!hasTexture);
    if (!hasTexture) put("pbr",false);
    const [min,max] = trFaceRange(activeValues());
    const field = controls.get("face_limit").input;
    field.min = min;
    field.max = max;
    field.placeholder = `${min.toLocaleString()}–${max.toLocaleString()}`;
  }

  function refresh(changed) {
    if (trMeshGen(action)) generationConstraints(changed);
    if (trImageGen(action)) {
      restrict("model",Object.keys(TRIPO_IMAGE_MODELS).filter(id => action !== "generation/image-to-image" || id !== "seedream_v4"));
      const model = read("model");
      restrict("size",trImageSize(model));
      restrict("quality",trImageQuality(model));
      hide("quality",!model.startsWith("chat_image"));
      hide("background",!model.startsWith("chat_image_2.5"));
      if (model.startsWith("chat_image_2.5") && read("background") === "transparent") put("output_format","png");
    }
    if (action === "models/convert") {
      restrict("format",read("quad") ? ["FBX"] : Object.keys(controls.get("format").field.options));
      hide("texture_packaging",read("format") !== "FBX");
      restrict("scale_mode",read("format")==="OBJ" ? ["factor"] : ["factor","height","longest_side"]);
      hide("scale_factor",read("scale_mode")!=="factor");
      hide("scale_value",read("scale_mode")==="factor");
      hide("fbx_preset",read("format") !== "FBX");
      hide("flatten_bottom_threshold",!read("flatten_bottom"));
    }
    if (action === "mesh/decimate") {
      hide("smart_uv",!["v4.0","v3.0"].includes(read("model")));
      hide("bake",read("model") === "v1.0");
      hide("part_names",read("model") === "v1.0");
    }
    if (action === "mesh/smartsegment") {
      const input = controls.get("source_file").input;
      const accept = sourceKind() === "image" ? "image/png,image/jpeg" : ".glb";
      if (input.accept !== accept) {
        input.value = "";
        input.accept = accept;
      }
    }
    if (action === "animations/rig") {
      const model = read("model");
      restrict("rig_type",model === "v1.0-20240301" ? ["biped"] : Object.keys(TRIPO_RIG_TYPES).filter(id => id !== "others" || model === "v3.0-20260909"));
      hide("spec",read("rig_type") !== "biped" || model !== "v3.0-20260909");
      if (model !== "v3.0-20260909") put("spec","tripo");
    }
    const manualViews = action === defaultAction && read("view_source") === "manual";
    $("trViewsMount").hidden = !manualViews;
    $("trLinks").hidden = !manualViews;
    if (action === defaultAction) hide("views_task",manualViews);
    $("trParameters").hidden = !$("trFields").childElementCount;
    switchProvider(provider);
    refreshQuote();
    refreshPreview();
    setButtons();
  }

  function refreshQuote() {
    const lines = trPrice(action,activeValues());
    quote = lines.length ? lines.reduce((sum,[,credits]) => sum + credits,0) : null;
    budget("tr",quote === null ? null : trCreditsToCents(quote));
    $("trQuote").textContent = quote === null ? "填写任务参数后计算" : `预计 ${trMoney(quote)}／次`;
    $("trQuoteItems").replaceChildren(...lines.map(([label,credits]) => node("li",label+" · "+trMoney(credits))));
  }

  function switchProvider(next) {
    provider = next;
    const showingTripo = provider === "tripo";
    $("hyPanel").hidden = showingTripo;
    $("tripoPanel").hidden = !showingTripo;
    $("showHy").setAttribute("aria-pressed",String(!showingTripo));
    $("showTripo").setAttribute("aria-pressed",String(showingTripo));
    $("showHy").classList.toggle("primary",!showingTripo);
    $("showTripo").classList.toggle("primary",showingTripo);
    $("hyUploadHint").hidden = showingTripo;
    const mount = $(showingTripo ? "trViewsMount" : "hyViewsMount");
    // A move preserves the selected File objects and the crop canvas.
    if ($("sharedMulti").parentElement !== mount) mount.append($("sharedMulti"));
    for (const view of Object.keys(cropViews)) {
      const visible = !showingTripo || Object.hasOwn(TRIPO_VIEWS,view);
      $(`local-${view}`).parentElement.hidden = !visible;
      const option = Array.from($("cropView").options).find(item => item.value === view);
      option.disabled = !visible;
      option.hidden = !visible;
    }
    if (showingTripo && !Object.hasOwn(TRIPO_VIEWS,$("cropView").value)) $("cropView").value = "front";
  }

  function setStatus(message,error=false) {
    window.studioDesk?.status(message,error);
    $("trStatus").textContent = message;
    $("trStatus").classList.toggle("error",error);
  }

  function setButtons() {
    const disabled = fileProtocol || working;
    $("trSubmit").disabled = disabled || polling || quote === null;
    $("trQuery").disabled = disabled;
    $("trAction").disabled = working;
    $("trBalance").disabled = disabled;
    $("trCheck").disabled = fileProtocol || checking;
    $("trStop").disabled = !polling;
    $("trFields").inert = working;
    $("trInputFields").inert = working;
    $("trViewsMount").inert = working;
    $("trLinks").inert = working;
  }

  function key() {
    return requestField("trKey","Tripo API Key");
  }

  async function api(endpoint,token,body) {
    const headers = {Authorization:"Bearer "+token};
    let data = body;
    if (body !== undefined && !(body instanceof Blob)) {
      headers["Content-Type"] = "application/json";
      data = JSON.stringify(body);
    }
    const res = await fetch("/api/tripo/"+endpoint,{method:body === undefined ? "GET" : "POST",headers,body:data});
    const json = await res.json().catch(() => null);
    if (!res.ok || json?.code !== 0 || !json.data || typeof json.data !== "object") {
      const message = json?.error?.message || json?.message || json?.msg || ("HTTP "+res.status);
      throw new Error(String(message).split(token).join("[已隐藏]"));
    }
    return json.data;
  }

  function trId(value) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw new Error("请填写有效的 Tripo 任务 ID。");
    return value;
  }

  function trSource(raw,kind) {
    if (kind === "task") return trId(raw);
    if (/^[A-Za-z0-9_-]{1,128}$/.test(raw)) return raw;
    return validUrl(raw,"来源");
  }

  async function upload(file,kind,token) {
    let ext = file.name.toLowerCase().split(".").pop();
    if (kind === "image") {
      if (file.type === "image/png") ext = "png";
      if (file.type === "image/jpeg" || ext === "jpeg") ext = "jpg";
      if (!["png","jpg"].includes(ext)) throw new Error("Tripo 本地图片支持 PNG 和 JPG。");
    } else if (!(kind === "glb" ? ["glb"] : ["glb","gltf","fbx","obj","stl"]).includes(ext)) {
      throw new Error(kind === "glb" ? "该操作只支持 GLB 模型。" : "请选择 GLB、GLTF、FBX、OBJ 或 STL 模型。");
    }
    const limit = kind === "image" ? 20 : 150;
    if (file.size === 0 || file.size > limit*1e6) throw new Error(`文件须大于 0 字节且不超过 ${limit} MB。`);
    const response = await api("files/"+ext,token,file);
    if (typeof response.file_token !== "string" || !response.file_token) throw new Error("Tripo 未返回文件 token。");
    return response.file_token;
  }

  function submissionSource() {
    const kind = sourceKind();
    if (!kind) return {kind};
    if (kind === "multi") {
      const fromTask = read("view_source") === "task";
      return fromTask ? {kind,fromTask,task:read("views_task").trim()} : {
        kind,views:submissionViews(TRIPO_VIEWS,view => $("local-"+view).files[0],view => linkInputs[view].value)
      };
    }
    return {kind,raw:read("source").trim(),file:controls.get("source_file")?.input.files[0]};
  }

  function previewItems(source,values) {
    const {kind,file,raw,fromTask,task,views} = source;
    const items = views ? viewPreviewItems(views) : [];
    if (task && fromTask) items.push({label:"来源任务 ID",text:task});
    if (file) items.push({label:kind === "image" ? "输入图片" : "源模型文件",file,image:kind === "image"});
    if (raw) {
      if (previewHttpUrl(raw)) items.push({label:kind === "image" ? "输入图片" : "来源链接",url:raw,image:kind === "image"});
      else items.push({label:kind === "task" ? "来源任务 ID" : "来源 ID 或文件 token",text:raw});
    }
    for (const [id,label] of [["prompt","文字描述"],["texture_prompt","贴图引导"],["hint","识别提示"]]) {
      const text = values[id]?.trim();
      if (text) items.push({label,text});
    }
    if (action === "generation/edit-multiview") {
      for (const [view,label] of Object.entries(TRIPO_VIEWS)) {
        const text = values[view].trim();
        if (text) items.push({label:label+"编辑指令",text});
      }
    }
    return items;
  }

  function refreshPreview() {
    submissionPreview.update(previewItems(submissionSource(),activeValues()));
  }

  function prepareSource({kind,fromTask,task,views,file,raw}) {
    if (!kind) return async () => ({});
    if (kind === "multi") {
      if (fromTask) {
        const id = trId(task);
        return async () => ({inputs:[{task_id:id}]});
      }
      if (views.length < 2 || !views.some(item => item.view === "front"))
        throw new Error("请提供正面图和至少一个额外视角。");
      const validated = views.map(item => {
        if (item.file && item.url) throw new Error(`${item.label}请只选择文件或链接之一。`);
        return {...item,url:item.url ? validUrl(item.url,item.label) : undefined};
      });
      return async token => {
        const inputs = [];
        for (const item of validated) {
          const input = item.file ? await upload(item.file,"image",token) : item.url;
          inputs.push({[item.view]:input});
        }
        return {inputs};
      };
    }
    if (file && raw) throw new Error("来源链接、任务 ID、本地文件三者只选一种。");
    if (!file && !raw) throw new Error(kind === "task" ? "请填写来源任务 ID。" : "请填写任务 ID、链接或选择文件。");
    if (file) return async token => ({input:await upload(file,kind,token)});
    const input = trSource(raw,kind);
    return async () => ({input});
  }

  function stopPoll() {
    clearTimeout(pollTimer);
    pollingRevision++;
    polling = false;
    setButtons();
  }

  function collectAssets(output,modelFormat) {
    const seen = new Set();
    const items = [];
    function collect(value,label) {
      if (typeof value === "string") {
        const url = safeAssetUrl(value);
        if (!url || seen.has(url)) return;
        seen.add(url);
        const type = label.replace(/_?url(s)?$/,"") || "asset";
        items.push({type,url,extension:type === "model" ? modelFormat : undefined});
      } else if (Array.isArray(value)) {
        for (const item of value) collect(item,label);
      } else if (value && typeof value === "object") {
        for (const [key,item] of Object.entries(value)) {
          if (/url/i.test(key) || /urls$/i.test(label)) collect(item,key);
        }
      }
    }
    for (const [label,value] of Object.entries(output || {})) {
      if (/url/i.test(label) || label === "animations") collect(value,label);
    }
    return items;
  }

  function clearResult() {
    assets = [];
    for (const id of ["trCost","trExpiry","trAssets","trPreview","trNext","trArchive"]) $(id).replaceChildren();
    $("trShowResult").hidden = true;
    $("trPreview").hidden = true;
    $("trAssetNote").textContent = "任务完成后可预览和下载生成结果。";
  }

  function rememberTask(task,id) {
    window.studioDesk?.progress(id,task.progress);
    const submitted = submittedTasks.get(id);
    const format = String(submitted?.format || task.input?.format || task.input?.out_format || "").toLowerCase();
    const extension = /^[a-z0-9]{1,8}$/.test(format) ? format : task.type === "image_to_splat" ? "splat" : "glb";
    const outputAssets = task.files_expired ? [] : collectAssets(task.output,extension);
    if (task.status === "success" || (terminal.has(task.status) && tripoCostCents(task) !== null)) {
      const cost = {provider:"tripo",id,model:submitted?.model || task.input?.model_version || task.input?.model || undefined,
        type:submitted?.type || task.type || undefined,created:resultTime(task.created_at) ?? undefined,
        estimate:submitted?.estimate,actual:tripoCostCents(task) ?? undefined};
      if (task.status === "success" && (outputAssets.length || task.files_expired)) {
        taskHistory.record({...cost,assets:outputAssets.length ? outputAssets : undefined,
          expired:task.files_expired === true,expires:resultTime(task.files_expire_at) ?? undefined});
      } else recordCost(cost);
    }
    return outputAssets;
  }

  function renderTask(task,id) {
    const names = {queued:"排队中",running:"处理中",success:"已完成",failed:"失败",cancelled:"已取消",banned:"已拒绝",expired:"已过期"};
    const percent = Number.isFinite(task.progress) && task.status !== "success" ? ` · ${task.progress}%` : "";
    setStatus((names[task.status] || "等待状态") + percent +
      (task.error_message ? " · " + task.error_message : ""),
      ["failed","banned","expired"].includes(task.status));
    if (task.status !== "success") return;
    $("trShowResult").hidden = false;
    $("trAssets").dataset.task = id;
    const cents = tripoCostCents(task);
    $("trCost").textContent = cents !== null ? "实际扣费 "+yuan(cents) :
      Number.isFinite(task.credits_consumed) ? "已扣 "+task.credits_consumed+" 积分，接口未返回人民币金额。" :
      "接口尚未返回实际扣费。";
    if (task.files_expire_at && !Number.isNaN(Date.parse(task.files_expire_at))) {
      $("trExpiry").textContent = "产物保留至 "+new Date(task.files_expire_at).toLocaleString();
    }
    if (task.files_expired) {
      $("trAssetNote").textContent = "";
      $("trAssets").textContent = "云端产物已过期，请使用此前保存的文件。";
      return;
    }
    const output = task.output || {};
    $("trAssetNote").textContent = assets.length ? `共 ${assets.length} 个文件` : "接口尚未返回可下载文件。";
    if (typeof output.riggable === "boolean") {
      $("trAssetNote").textContent = "";
      $("trAssets").textContent = output.riggable
        ? `可绑骨 · ${TRIPO_RIG_TYPES[output.rig_type] || output.rig_type || "由 Tripo 判断骨架"}`
        : "检查结果显示该模型不适合自动绑骨。";
    }
    const modelUrl = safeAssetUrl(output.model_url) || safeAssetUrl(output.seg_model_url) || "";
    const preview = assets.find(item => /rendered_image|generated_image|front_view|uv_render/.test(item.type));
    if (preview) {
      const img = node("img");
      img.src = preview.url;
      img.alt = "Tripo 任务预览";
      img.referrerPolicy = "no-referrer";
      $("trPreview").replaceChildren(img);
      $("trPreview").hidden = false;
    }
    const resultAssets = assets;
    assets.forEach((item,index) => {
      const row = node("div",null,"asset");
      const actions = node("div",null,"actions");
      const title = {model:"模型",rendered_image:"预览图",generated_image:"生成图片",uv_render:"UV 预览"};
      const save = node("button","下载");
      save.type = "button";
      save.onclick = async () => {
        save.disabled = true;
        try { await saveAsset(item,index,"/tripo-asset",$("trPrefix").value || "tripo-3d",resultAssets); }
        catch { setStatus("保存失败，可从产物的原链接下载。",true); }
        finally { save.disabled = false; }
      };
      const link = node("a","原链接");
      link.href = item.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      actions.append(save,link);
      addLibraryActions(actions,{provider:"tripo",id,assets:resultAssets},item);
      row.append(node("strong",title[item.type] || item.type),actions);
      $("trAssets").append(row);
    });

    const next = [];
    if (modelUrl && !new URL(modelUrl).pathname.toLowerCase().endsWith(".splat")) {
      const generation = ["text_to_model","image_to_model","multiview_to_model"].includes(task.type);
      const input = generation ? id : modelUrl;
      for (const command of ["models/convert","mesh/decimate","models/texture","animations/rig-check"]) {
        next.push([command,input]);
      }
      if (task.type === "mesh_segment") next.push(["mesh/complete",id]);
    }
    if (task.type === "image_to_multiview") {
      next.push([defaultAction,id],["generation/edit-multiview",id]);
    }
    if (task.type === "animate_rig") next.push(["animations/retarget",id]);
    if (task.type === "animate_prerigcheck" && output.riggable && task.input?.input) {
      next.push(["animations/rig",task.input.input]);
    }
    for (const [command,input] of next) {
      const button = node("button",TRIPO_ACTIONS[command][1]);
      button.type = "button";
      button.onclick = () => { if (!working) showAction(command,input); };
      $("trNext").append(button);
    }
  }

  const terminal = new Set(["success","failed","cancelled","banned","expired"]);
  async function queryTask(id,token) {
    const task = await api("tasks/"+id,token);
    const outputAssets = rememberTask(task,id);
    if (terminal.has(task.status)) pendingTasks.finish("tripo",id);
    if ($("trJob").value.trim() === id) {
      assets = outputAssets;
      renderTask({...task,error_message:
        typeof task.error_message === "string" ? task.error_message.split(token).join("[已隐藏]") : ""},id);
    }
    return task.status;
  }

  function beginPoll(id,token) {
    polling = true;
    const revision = ++pollingRevision;
    const expires = Date.now() + 30 * 60 * 1000;
    const tick = async () => {
      if (revision !== pollingRevision) return;
      try {
        if (Date.now() > expires) {
          stopPoll();
          setStatus("已暂停等待，可用任务 ID 继续查询。");
          return;
        }
        if (terminal.has(await queryTask(id,token))) {
          if (revision === pollingRevision) stopPoll();
        } else if (revision === pollingRevision) {
          pollTimer = setTimeout(tick,3000);
        }
      } catch (error) {
        if (revision === pollingRevision) {
          stopPoll();
          setStatus(error.message,true);
        }
      }
    };
    pollTimer = setTimeout(tick,1500);
    setButtons();
  }

  $("trSubmit").onclick = async () => {
    if (working || polling || quote === null) return;
    working = true;
    setButtons();
    try {
      const token = key();
      const endpoint = action;
      const values = activeValues();
      const body = trPayload(endpoint,values);
      const inputs = submissionSource();
      const preview = previewItems(inputs,values);
      const source = prepareSource(inputs);
      const estimate = trCreditsToCents(quote);
      setStatus(`正在准备输入并提交 · 预计 ${yuan(estimate)}`);
      Object.assign(body,await source(token));
      const result = await api(endpoint,token,body);
      const id = trId(result.task_id ?? "");
      submissionPreview.commit(preview,id);
      submittedTasks.set(id,{format:body.format || body.out_format,model:body.model,
        type:TRIPO_ACTIONS[endpoint][1],estimate});
      pendingTasks.track("tripo",id,submittedTasks.get(id));
      recordCost({provider:"tripo",id,...submittedTasks.get(id)});
      clearResult();
      $("trJob").value = id;
      setStatus("已创建任务，等待 Tripo 返回结果。");
      beginPoll(id,token);
    } catch (error) {
      setStatus(error.message,true);
    } finally {
      working = false;
      setButtons();
    }
  };

  $("trQuery").onclick = async () => {
    if (working) return;
    stopPoll();
    working = true;
    setButtons();
    try {
      const token = key();
      const id = trId($("trJob").value.trim());
      clearResult();
      const status = await queryTask(id,token);
      if (!terminal.has(status) && $("trJob").value.trim() === id) beginPoll(id,token);
    } catch (error) {
      setStatus(error.message,true);
    } finally {
      working = false;
      setButtons();
    }
  };
  $("trJob").oninput = () => { stopPoll(); clearResult(); };
  $("trStop").onclick = () => { stopPoll(); setStatus("已停止本地轮询。可用任务 ID 继续查询。"); };
  $("trBalance").onclick = async () => {
    if (working) return;
    working = true;
    setButtons();
    try {
      const data = await api("account/balance",key());
      const amount = typeof data.balance_amount === "string" && /^\d+(\.\d{1,2})?$/.test(data.balance_amount)
        ? "¥"+data.balance_amount : Number.isFinite(data.balance) ? trMoney(data.balance) : "暂未返回";
      $("trBalanceNote").textContent = "可用余额 "+amount;
    } catch (error) { $("trBalanceNote").textContent = error.message; }
    finally { working = false; setButtons(); }
  };
  $("trCheck").onclick = async () => {
    if (checking) return;
    checking = true;
    setButtons();
    $("trConnection").textContent = "正在检测…";
    try {
      const token = $("trKey").value.trim() ? key() : "";
      const headers = token ? {Authorization:"Bearer "+token} : {};
      const response = await fetch("/api/tripo/check",{headers});
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Tripo 连接检测失败。");
      const messages = {
        authenticated:"已连通 Tripo，API Key 验证成功。",
        reachable:"已连通 Tripo。填写 API Key 后可验证鉴权。",
        invalid_key:"已连通 Tripo，但 API Key 无效或已撤销。",
        forbidden:"已连通 Tripo，但当前 API Key 无权查询余额。"
      };
      $("trConnection").textContent = messages[data.result] ||
        `收到 HTTP ${data.upstream_status}，但未收到 Tripo 预期响应。`;
    } catch (error) {
      $("trConnection").textContent = error.message;
    } finally {
      checking = false;
      setButtons();
    }
  };

  $("showHy").onclick = () => switchProvider("hy");
  $("showTripo").onclick = () => switchProvider("tripo");
  $("trAction").onchange = () => showAction($("trAction").value);
  const groups = new Map();
  for (const [endpoint,[group,title]] of Object.entries(TRIPO_ACTIONS)) {
    if (!groups.has(group)) {
      const optionGroup = node("optgroup");
      optionGroup.label = group;
      $("trAction").append(optionGroup);
      groups.set(group,optionGroup);
    }
    groups.get(group).append(new Option(title,endpoint));
  }
  for (const [view,name] of Object.entries(TRIPO_VIEWS)) {
    const input = node("input");
    input.type = "url";
    input.placeholder = "https://…";
    input.id = "tr-link-"+view;
    linkInputs[view] = input;
    input.addEventListener("input",refreshPreview);
    const label = node("label",name+"链接","field");
    label.append(input);
    $("trLinkFields").append(label);
  }
  showAction(action);

  function validateProfile(settings) {
    if (!settings || !Object.hasOwn(TRIPO_ACTIONS,settings.action) || !["tripo","hy"].includes(settings.provider) ||
        typeof settings.key !== "string" || typeof settings.prefix !== "string" ||
        !settings.drafts || Array.isArray(settings.drafts) || typeof settings.drafts !== "object") {
      throw new Error("Tripo 配置格式不正确。");
    }
    const drafts = new Map();
    for (const [endpoint,details] of Object.entries(TRIPO_ACTIONS)) {
      if (!Object.hasOwn(settings.drafts,endpoint)) continue;
      const source = settings.drafts[endpoint];
      if (!source || typeof source !== "object" || Array.isArray(source)) throw new Error("Tripo 任务配置格式不正确。");
      const validated = {};
      for (const field of details[4]) {
        const value = source[field.id];
        if (typeof value !== (field.type === "checkbox" ? "boolean" : "string") ||
            (field.options && !Object.hasOwn(field.options,value))) {
          throw new Error("Tripo 任务参数无效："+field.label);
        }
        validated[field.id] = value;
      }
      drafts.set(endpoint,validated);
    }
    return {action:settings.action,provider:settings.provider,key:settings.key,prefix:settings.prefix,drafts};
  }

  return {
    isBusy:() => working || polling,
    refreshQuote,
    refreshPreview,
    async resumeTask(entry) {
      const task = await api("tasks/"+trId(entry.id),key());
      submittedTasks.set(entry.id,entry);
      const results = rememberTask(task,entry.id);
      if (task.status === "success" && !working && !polling && !$("trJob").value.trim()) {
        clearResult();
        $("trJob").value = entry.id;
        assets = results;
        renderTask({...task,error_message:""},entry.id);
      }
      return task.status;
    },
    applyPreset({action:target,values}) {
      const profile = validateProfile({provider:"tripo",key:"",prefix:"",action:target,drafts:{[target]:values}});
      saveDraft();
      valuesByAction.set(target,profile.drafts.get(target));
      showAction(target,undefined,false);
    },
    async refreshHistory(entry) {
      const task = await api("tasks/"+trId(entry.id),key());
      const outputAssets = rememberTask(task,entry.id);
      if (task.files_expired) throw new Error("Tripo 云端产物已过期。");
      if (task.status !== "success" || !outputAssets.length) throw new Error("Tripo 暂未返回可用产物链接。");
    },
    profile:() => {
      saveDraft();
      return {provider,action,key:$("trKey").value,prefix:$("trPrefix").value,
        drafts:Object.fromEntries(valuesByAction)};
    },
    validateProfile,
    restore(settings) {
      $("trKey").value = settings.key;
      $("trPrefix").value = settings.prefix;
      valuesByAction.clear();
      for (const [endpoint,draft] of settings.drafts) valuesByAction.set(endpoint,draft);
      provider = settings.provider;
      showAction(settings.action,undefined,false);
    }
  };
}

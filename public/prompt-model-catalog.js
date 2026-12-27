/* CHEATLAB prompt-model selector catalog.
 * Company/model names are discovery labels, not a guarantee that a provider still serves an API ID.
 * Historical entries stay selectable so authors can mark compatibility with older systems.
 */
window.CHEATLAB_PROMPT_MODEL_CATALOG = {
  version: 1,
  verifiedAt: "2026-12-27",
  companies: [
    {
      id:"openai", name:"OpenAI", region:"global", logo:"openai.svg",
      source:"https://developers.openai.com/api/docs/models/all",
      models:[
        "GPT-6.3 Astra","GPT-6.2 Sol","GPT-6.1 Terra","GPT-6 Luna",
        "GPT-5.4","GPT-5.3 Chat","GPT-5.3-Codex","GPT-5.2","GPT-5.2-Codex",
        "GPT-5.1","GPT-5.1-Codex","GPT-5.1-Codex-Max","GPT-5.1-Codex-Mini",
        "GPT-5","GPT-5 mini","GPT-5 nano","GPT-5 pro",
        "GPT-4.5 Preview","GPT-4.1","GPT-4.1 mini","GPT-4.1 nano",
        "GPT-4o","GPT-4o mini","GPT-4 Turbo","GPT-4","GPT-3.5 Turbo","GPT-3",
        "o1","o1-mini","o1-preview","o1-pro","o3","o3-mini","o3-pro","o4-mini",
        "Codex","codex-mini-latest","GPT-Image-2.6 Sunburst","GPT-Image-2.6 Flare",
        "GPT-Image-2.5 Sunburst","GPT-Image-2.5 Flare","GPT-Live-1.2","GPT-Live-1.1",
        "GPT-Realtime-2.1","GPT-Realtime-2.1 mini","GPT-Realtime-1.5","GPT-Audio-1.5",
        "GPT-Transcribe","Whisper","TTS-1","TTS-1 HD"
      ],
      legacy:["GPT-3","GPT-3.5 Turbo","GPT-4","GPT-4 Turbo","GPT-4o","GPT-4o mini","GPT-4.5 Preview","GPT-4.1","GPT-4.1 mini","GPT-4.1 nano","GPT-5","GPT-5 mini","GPT-5 nano","GPT-5.1","o1","o1-mini","o1-preview","o3-mini","o4-mini","Whisper","TTS-1","TTS-1 HD"]
    },
    {
      id:"anthropic", name:"Anthropic", region:"global", logo:"anthropic.svg",
      source:"https://platform.claude.com/docs/en/models/overview",
      models:[
        "Claude Fable 5.2","Claude Opus 5.6","Claude Sonnet 5.6","Claude Haiku 5.5",
        "Claude Opus 5.5","Claude Sonnet 5.5","Claude Haiku 5.4",
        "Claude Opus 4.5","Claude Sonnet 4.5","Claude Haiku 4.5",
        "Claude Opus 4.1","Claude Sonnet 4","Claude Opus 4",
        "Claude 3.7 Sonnet","Claude 3.5 Sonnet","Claude 3.5 Haiku",
        "Claude 3 Opus","Claude 3 Sonnet","Claude 3 Haiku",
        "Claude 2.1","Claude 2","Claude Instant 1.2","Claude 1.3"
      ],
      legacy:["Claude Opus 4.5","Claude Sonnet 4.5","Claude Haiku 4.5","Claude Opus 4.1","Claude Sonnet 4","Claude Opus 4","Claude 3.7 Sonnet","Claude 3.5 Sonnet","Claude 3.5 Haiku","Claude 3 Opus","Claude 3 Sonnet","Claude 3 Haiku","Claude 2.1","Claude 2","Claude Instant 1.2","Claude 1.3"]
    },
    {
      id:"google", name:"Google / DeepMind", region:"global", logo:"google.svg",
      source:"https://docs.cloud.google.com/gemini/platform/models/model-versions",
      models:[
        "Gemini 4 Argon","Gemini 3.8 Live","Gemini 3.8 Flash","Gemini 3.5 Flash","Gemini 3.5 Flash Lite","Gemini 3.1 Flash Lite",
        "Gemini 3 Pro","Gemini 3 Flash","Gemini 2.5 Pro","Gemini 2.5 Flash","Gemini 2.5 Flash Lite",
        "Gemini 2.0 Pro","Gemini 2.0 Flash","Gemini 2.0 Flash Lite",
        "Gemini 1.5 Pro","Gemini 1.5 Flash","Gemini 1.0 Pro","Gemini Nano",
        "Gemini Live","Gemini Robotics",
        "Gemma 4","Gemma 3","Gemma 3n","Gemma 2","Gemma 1","CodeGemma","FunctionGemma",
        "PaLM 2","Bard (legacy model family)"
      ],
      legacy:["Gemini 2.5 Pro","Gemini 2.5 Flash","Gemini 2.5 Flash Lite","Gemini 2.0 Pro","Gemini 2.0 Flash","Gemini 2.0 Flash Lite","Gemini 1.5 Pro","Gemini 1.5 Flash","Gemini 1.0 Pro","PaLM 2","Bard (legacy model family)"]
    },
    {
      id:"xai", name:"xAI", region:"global", logo:"xai.svg",
      source:"https://x.ai/",
      models:["Grok 4.7","Grok 4.6","Grok 4.5","Grok 4.1","Grok 4 Fast","Grok 4","Grok 3","Grok 2","Grok 1.5","Grok 1"],
      legacy:["Grok 1","Grok 1.5","Grok 2","Grok 3","Grok 4"]
    },
    {
      id:"meta", name:"Meta", region:"global", logo:"meta.svg",
      source:"https://huggingface.co/meta-llama",
      models:[
        "Llama 4 Scout","Llama 4 Maverick","Llama 4 Behemoth (announced family)",
        "Llama 3.3","Llama 3.2","Llama 3.2 Vision","Llama 3.1","Llama 3","Llama 2","Llama 1",
        "Code Llama","Llama Guard","Prompt Guard","Llama Stack"
      ],
      legacy:["Llama 3.3","Llama 3.2","Llama 3.2 Vision","Llama 3.1","Llama 3","Llama 2","Llama 1","Code Llama"]
    },
    {
      id:"mistral", name:"Mistral AI", region:"global", logo:"mistral.svg",
      source:"https://docs.mistral.ai/models",
      models:[
        "Mistral 5 Flash","Mistral 5 Nano","Mistral Small 4","Mistral Large 2.1","Mistral Large 2",
        "Mistral Medium 3.5","Mistral Small 3","Mistral 7B","Mixtral 8x7B","Mixtral 8x22B",
        "Ministral 3 3B","Ministral 3 8B","Ministral 3 14B",
        "Codestral","Codestral Embed","Devstral 2","Devstral Medium","Devstral Small 2","Devstral Small 1.1",
        "Magistral Medium","Magistral Small","Mathstral 7B","Pixtral 12B","Pixtral Large",
        "Voxtral Mini","Voxtral Mini Transcribe","Leanstral","Mistral Nemo","Mistral OCR"
      ],
      legacy:["Mistral 7B","Mixtral 8x7B","Mixtral 8x22B","Mathstral 7B","Pixtral 12B","Pixtral Large","Devstral Medium","Devstral Small 1.1"]
    },
    {
      id:"cohere", name:"Cohere", region:"global", logo:"cohere.svg",
      source:"https://cohere.com/models",
      models:["Command A","Command A+","Command R+","Command R","Command R7B","Command R 08-2024","Command R+ 08-2024","Aya Expanse","Aya Vision","Embed","Rerank"],
      legacy:["Command R 08-2024","Command R+ 08-2024","Command R","Command R+"]
    },
    {
      id:"microsoft", name:"Microsoft", region:"global", logo:"microsoft.svg",
      source:"https://azure.microsoft.com/products/ai-foundry/models",
      models:["Phi-4","Phi-4 mini","Phi-4 multimodal","Phi-4 reasoning","Phi-3.5","Phi-3","Phi-2","Phi-1.5","Phi-1","Orca 2","WizardLM"],
      legacy:["Phi-3.5","Phi-3","Phi-2","Phi-1.5","Phi-1","Orca 2","WizardLM"]
    },
    {
      id:"amazon", name:"Amazon", region:"global", logo:"",
      source:"https://aws.amazon.com/bedrock/nova/",
      models:["Nova 2","Nova Premier","Nova Pro","Nova Lite","Nova Micro","Nova Canvas","Nova Reel","Titan Text","Titan Text Lite","Titan Text Express","Titan Embeddings"],
      legacy:["Titan Text","Titan Text Lite","Titan Text Express"]
    },
    {
      id:"ai21", name:"AI21 Labs", region:"global", logo:"ai21.svg",
      source:"https://www.ai21.com/",
      models:["Jamba 1.5 Large","Jamba 1.5 Mini","Jamba Large","Jamba Mini","Jamba Instruct","Jurassic-2 Ultra","Jurassic-2 Mid","Jurassic-1 Jumbo","Jurassic-1 Grande"],
      legacy:["Jurassic-2 Ultra","Jurassic-2 Mid","Jurassic-1 Jumbo","Jurassic-1 Grande"]
    },
    {
      id:"nvidia", name:"NVIDIA", region:"global", logo:"nvidia.svg",
      source:"https://build.nvidia.com/",
      models:["Nemotron 4 340B","Nemotron 3 Nano","Nemotron Nano","Nemotron Super","Nemotron Ultra","Nemotron-H","Nemotron-CC","Nemotron-3-Nano-30B-A3B"],
      legacy:["Nemotron 4 340B"]
    },
    {
      id:"ibm", name:"IBM", region:"global", logo:"ibm.svg",
      source:"https://www.ibm.com/granite",
      models:["Granite 4","Granite 3.3","Granite 3.2","Granite 3.1","Granite 3","Granite Code","Granite Guardian","Granite Vision","Granite Embedding"],
      legacy:["Granite 3.3","Granite 3.2","Granite 3.1","Granite 3"]
    },
    {
      id:"perplexity", name:"Perplexity", region:"global", logo:"perplexity.svg",
      source:"https://docs.perplexity.ai/",
      models:["Sonar","Sonar Pro","Sonar Reasoning","Sonar Reasoning Pro","Sonar Deep Research","Sonar Huge","PPLX Online","PPLX 70B Online","PPLX 7B Online"],
      legacy:["PPLX Online","PPLX 70B Online","PPLX 7B Online"]
    },
    {
      id:"deepseek", name:"DeepSeek", region:"china", logo:"deepseek.svg",
      source:"https://api-docs.deepseek.com/updates/",
      models:["DeepSeek V4 Pro","DeepSeek V4 Flash","DeepSeek V3.2","DeepSeek V3.2 Speciale","DeepSeek V3.1 Terminus","DeepSeek V3.1","DeepSeek V3","DeepSeek R1","DeepSeek R1 Zero","DeepSeek R1 Distill","DeepSeek V2.5","DeepSeek V2","DeepSeek Coder V2","DeepSeek Coder","DeepSeek LLM 67B","DeepSeek LLM 7B","DeepSeek Math","DeepSeek Prover","Janus Pro","Janus"],
      legacy:["DeepSeek V3.2 Speciale","DeepSeek V3.1 Terminus","DeepSeek V3.1","DeepSeek V3","DeepSeek R1","DeepSeek R1 Zero","DeepSeek V2.5","DeepSeek V2","DeepSeek Coder V2","DeepSeek Coder","DeepSeek LLM 67B","DeepSeek LLM 7B","DeepSeek Math","DeepSeek Prover","Janus Pro","Janus"]
    },
    {
      id:"alibaba", name:"Alibaba / Qwen", region:"china", logo:"qwen.svg",
      source:"https://huggingface.co/collections/Qwen/qwen",
      models:["Qwen4","Qwen3.8","Qwen3.6","Qwen3.5","Qwen3-Next","Qwen3","Qwen2.5","Qwen2","Qwen1.5","Qwen1",
        "Qwen3 Coder Next","Qwen3 Coder","Qwen3 VL","Qwen3 Omni","Qwen3 ASR","Qwen3 TTS","Qwen3 Embedding","Qwen3 Reranker",
        "Qwen2.5 Omni","Qwen2.5 VL","Qwen2.5 Coder","Qwen2.5 Math","Qwen2 Audio","Qwen2 VL","Qwen2 Math",
        "QwQ","QVQ","Qwen Image","Qwen Agent","Qwen Long"],
      legacy:["Qwen2.5 Omni","Qwen2.5 VL","Qwen2.5 Coder","Qwen2.5 Math","Qwen2 Audio","Qwen2 VL","Qwen2 Math","Qwen2","Qwen1.5","Qwen1"]
    },
    {
      id:"moonshot", name:"Moonshot AI / Kimi", region:"china", logo:"kimi.svg",
      source:"https://platform.kimi.ai/docs/models",
      models:["Kimi K3.2 Flash","Kimi K3.1 Pro","Kimi K3","Kimi K2.7 Code","Kimi K2.6","Kimi K2.5","Kimi K2","Kimi K1.5","Moonshot v1 8K","Moonshot v1 32K","Moonshot v1 128K","Moonshot v1 Auto","Kimi Vision","Kimi Thinking"],
      legacy:["Kimi K2.7 Code","Kimi K2.6","Kimi K2.5","Kimi K2","Kimi K1.5","Moonshot v1 8K","Moonshot v1 32K","Moonshot v1 128K","Moonshot v1 Auto","Kimi Thinking"]
    },
    {
      id:"zai", name:"Z.ai / Zhipu", region:"china", logo:"zai.svg",
      source:"https://docs.z.ai/guides/llm/glm-5.4",
      models:["GLM-5.4","GLM-5.3","GLM-5.3 Flash","GLM-5.2","GLM-5.1","GLM-5","GLM-4.7","GLM-4.6","GLM-4.5","GLM-4.5 Air","GLM-4","GLM-3","ChatGLM3","ChatGLM2","CogView"],
      legacy:["GLM-5.2","GLM-5.1","GLM-5","GLM-4.7","GLM-4.6","GLM-4.5","GLM-4.5 Air","GLM-4","GLM-3","ChatGLM3","ChatGLM2"]
    },
    {
      id:"minimax", name:"MiniMax", region:"china", logo:"minimax.svg",
      source:"https://platform.minimax.io/docs/guides/text-generation",
      models:["MiniMax M4","MiniMax M4 Highspeed","MiniMax M3.1 Flash","MiniMax M3","MiniMax M2.5","MiniMax M2.1","MiniMax M2","MiniMax M1","abab 6.5","abab 6","abab 5.5","Hailuo Text"],
      legacy:["MiniMax M3.1 Flash","MiniMax M3","MiniMax M2.5","MiniMax M2.1","MiniMax M2","MiniMax M1","abab 6.5","abab 6","abab 5.5"]
    },
    {
      id:"bytedance", name:"ByteDance / Seed / Doubao", region:"china", logo:"bytedance.svg",
      source:"https://seed.bytedance.com/en/seed_model_portfolio",
      models:["Seed 2.1","Seed 2.0 Pro","Seed 2.0 Lite","Seed 2.0 Mini","Seed 2.0 Code","Seed 1.8","Seed 1.6","Seed 1.5 VL","Doubao 1.5 Pro","Doubao Pro","Doubao Lite","Doubao Flash","Doubao Character","Seed Diffusion Preview"],
      legacy:["Seed 2.0 Pro","Seed 2.0 Lite","Seed 2.0 Mini","Seed 2.0 Code","Seed 1.8","Seed 1.6","Seed 1.5 VL","Doubao 1.5 Pro","Seed Diffusion Preview"]
    },
    {
      id:"tencent", name:"Tencent / Hunyuan", region:"china", logo:"tencent.svg",
      source:"https://cloud.tencent.com/product/hunyuan",
      models:["Hunyuan 3.0","Hunyuan T1","Hunyuan A13B","Hunyuan Turbo","Hunyuan Large","Hunyuan Pro","Hunyuan Standard","Hunyuan Lite","Hunyuan Code","Hunyuan Vision","Hunyuan DiT"],
      legacy:["Hunyuan T1","Hunyuan A13B","Hunyuan Turbo","Hunyuan Large","Hunyuan Pro","Hunyuan Standard","Hunyuan Lite","Hunyuan Code","Hunyuan Vision","Hunyuan DiT"]
    },
    {
      id:"baidu", name:"Baidu / ERNIE", region:"china", logo:"baidu.svg",
      source:"https://ernie.baidu.com/",
      models:["ERNIE 5.5 Flash Preview","ERNIE 5.5 Flash Base","ERNIE 5.1","ERNIE 5.0","ERNIE 4.5","ERNIE 4.0","ERNIE 3.5","ERNIE Bot","ERNIE Speed","ERNIE Lite","ERNIE Tiny"],
      legacy:["ERNIE 5.1","ERNIE 5.0","ERNIE 4.5","ERNIE 4.0","ERNIE 3.5","ERNIE Bot","ERNIE Speed","ERNIE Lite","ERNIE Tiny"]
    },
    {
      id:"xiaomi", name:"Xiaomi / MiMo", region:"china", logo:"xiaomi.svg",
      source:"https://mimo.mi.com/docs/en-US/updates/model",
      models:["MiMo V2.6 Pro","MiMo V2.6 Flash","MiMo V2.6 Pro Ultraspeed","MiMo V2 Pro","MiMo V2 Flash","MiMo V2.5 ASR","MiMo V2.5 TTS","MiMo V2.5 Voice Clone"],
      legacy:["MiMo V2 Pro","MiMo V2 Flash","MiMo V2.5 ASR","MiMo V2.5 TTS","MiMo V2.5 Voice Clone"]
    },
    {
      id:"stepfun", name:"StepFun", region:"china", logo:"stepfun.svg",
      source:"https://platform.stepfun.com/docs/zh/guides/models/list",
      models:["Step 5","Step 5 Preview","Step 3.7 Flash","Step 3.5 Flash","Step 3.5 Flash 2603","Step 1o Turbo Vision","Step 2","Step 1.5","Step 1V","Step Audio 3"],
      legacy:["Step 5 Preview","Step 3.5 Flash","Step 3.5 Flash 2603","Step 1o Turbo Vision","Step 2","Step 1.5","Step 1V"]
    },
    {
      id:"01ai", name:"01.AI / Yi", region:"china", logo:"",
      source:"https://huggingface.co/01-ai",
      models:["Yi Large","Yi Large Turbo","Yi Lightning","Yi 1.5 34B","Yi 1.5 9B","Yi 1.5 6B","Yi 34B","Yi 9B","Yi 6B","Yi VL 34B","Yi VL 6B","Yi Coder"],
      legacy:["Yi 1.5 34B","Yi 1.5 9B","Yi 1.5 6B","Yi 34B","Yi 9B","Yi 6B","Yi VL 34B","Yi VL 6B","Yi Coder"]
    },
    {
      id:"internlm", name:"Shanghai AI Lab / InternLM", region:"china", logo:"internlm.svg",
      source:"https://github.com/InternLM/InternLM",
      models:["InternLM3 8B","InternLM2.5 1.8B","InternLM2.5 7B","InternLM2.5 20B","InternLM2 1.8B","InternLM2 7B","InternLM2 20B","InternLM 20B","InternLM 7B","InternVL 3","InternVL 2.5","InternVL 2"],
      legacy:["InternLM2.5 1.8B","InternLM2.5 7B","InternLM2.5 20B","InternLM2 1.8B","InternLM2 7B","InternLM2 20B","InternLM 20B","InternLM 7B","InternVL 2.5","InternVL 2"]
    },
    {
      id:"openbmb", name:"OpenBMB / MiniCPM", region:"china", logo:"",
      source:"https://github.com/OpenBMB",
      models:["MiniCPM 4","MiniCPM 3","MiniCPM 2.6","MiniCPM 2.5","MiniCPM 2","MiniCPM-V 4.5","MiniCPM-V 2.6","MiniCPM-o 2.6","MiniCPM-Llama3-V 2.5"],
      legacy:["MiniCPM 3","MiniCPM 2.6","MiniCPM 2.5","MiniCPM 2","MiniCPM-V 2.6","MiniCPM-o 2.6"]
    },
    {
      id:"baichuan", name:"Baichuan", region:"china", logo:"baichuan.svg",
      source:"https://github.com/baichuan-inc",
      models:["Baichuan 2 13B","Baichuan 2 7B","Baichuan 13B","Baichuan 7B","Baichuan Omni"],
      legacy:["Baichuan 2 13B","Baichuan 2 7B","Baichuan 13B","Baichuan 7B"]
    },
    {
      id:"skywork", name:"Kunlun Tech / Skywork", region:"china", logo:"skywork.svg",
      source:"https://huggingface.co/Skywork",
      models:["Skywork 2","Skywork 13B","Skywork o1","Skywork R1V","Skywork OR1","Skywork Math"],
      legacy:["Skywork 2","Skywork 13B","Skywork o1","Skywork R1V","Skywork OR1"]
    },
    {
      id:"iflytek", name:"iFlytek / Spark", region:"china", logo:"iflytek.svg",
      source:"https://www.xfyun.cn/",
      models:["Spark X2","Spark X1","Spark 4.0","Spark 3.5","Spark 3.0","Spark 2.0","Spark 1.0"],
      legacy:["Spark X1","Spark 4.0","Spark 3.5","Spark 3.0","Spark 2.0","Spark 1.0"]
    },
    {
      id:"sensenova", name:"SenseTime / SenseNova", region:"china", logo:"sensenova.svg",
      source:"https://www.sensetime.com/",
      models:["SenseNova 5.7","SenseNova 5.5","SenseNova 5.0","SenseNova 4.0","SenseChat","SenseNova Vision"],
      legacy:["SenseNova 5.5","SenseNova 5.0","SenseNova 4.0","SenseChat"]
    },
    {
      id:"huawei", name:"Huawei / Pangu", region:"china", logo:"huawei.svg",
      source:"https://www.huaweicloud.com/product/pangu.html",
      models:["Pangu 5.0","Pangu 3.0","Pangu Pro","Pangu Ultra","Pangu MoE","Pangu NLP"],
      legacy:["Pangu 3.0","Pangu Pro","Pangu NLP"]
    },
    {
      id:"antgroup", name:"Ant Group / Ling", region:"china", logo:"antgroup.svg",
      source:"https://huggingface.co/collections",
      models:["Ling 1.0","Ling Plus","Ling Flash","Ling Ultra","Ring 1T"],
      legacy:["Ling 1.0","Ling Plus","Ling Flash"]
    },
    {
      id:"ai360", name:"360 AI / Zhinao", region:"china", logo:"ai360.svg",
      source:"https://github.com/360AI",
      models:["360 Zhinao 3","360 Zhinao 2","360GPT"],
      legacy:["360 Zhinao 2","360GPT"]
    },
    {
      id:"tii", name:"TII / Falcon", region:"open", logo:"tii.svg",
      source:"https://huggingface.co/tiiuae",
      models:["Falcon 3 10B","Falcon 3 7B","Falcon 2 11B","Falcon 2 40B","Falcon 180B","Falcon 40B","Falcon 7B"],
      legacy:["Falcon 2 11B","Falcon 2 40B","Falcon 180B","Falcon 40B","Falcon 7B"]
    },
    {
      id:"ai2", name:"Allen AI / OLMo", region:"open", logo:"",
      source:"https://allenai.org/olmo",
      models:["OLMo 3","OLMo 2","OLMo 1","OLMoE","OLMo 2 Think","OLMo 2 Instruct"],
      legacy:["OLMo 2","OLMo 1","OLMoE"]
    },
    {
      id:"databricks", name:"Databricks", region:"open", logo:"",
      source:"https://www.databricks.com/",
      models:["DBRX","DBRX Instruct"],
      legacy:["DBRX","DBRX Instruct"]
    },
    {
      id:"local", name:"Локальные модели и среды", region:"local", logo:"ollama.svg", kind:"platform",
      source:"https://ollama.com/library",
      models:["Ollama — любая модель из библиотеки","LM Studio — любая GGUF-модель","llama.cpp — локальная GGUF-модель","vLLM — любая совместимая модель","Hugging Face Transformers — любая модель","Jan — локальная модель","GPT4All — локальная модель","Open WebUI — подключённая модель","LocalAI — подключённая модель","KoboldCpp — локальная GGUF-модель","Собственная модель / свой API ID"]
    }
  ]
};

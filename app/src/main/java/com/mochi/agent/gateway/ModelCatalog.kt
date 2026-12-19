package com.mochi.agent.gateway

/**
 * Categorized taxonomy of all AI models consumed by MochiAgent.
 * Keeps LLM, TTS, ASR, Vision, and Embedding responsibilities decoupled.
 */
enum class ModelCategory(val id: String, val label: String) {
    LLM("llm", "对话与推理大模型"),
    TTS("tts", "语音合成模型"),
    ASR("asr", "语音与情绪识别模型"),
    VISION("vision", "多模态视觉理解模型"),
    EMBEDDING("embedding", "长期记忆向量嵌入模型")
}

data class GatewayProviderSpec(
    val id: String,
    val category: ModelCategory,
    val displayName: String,
    val isOpenSource: Boolean,
    val license: String,
    val runsLocally: Boolean,
    val defaultVoiceOrModel: String = ""
)

object ModelCatalog {
    val providers: List<GatewayProviderSpec> = listOf(
        // 1. Chat & Reasoning LLM
        GatewayProviderSpec("deepseek", ModelCategory.LLM, "DeepSeek V3 / Reasoner", true, "MIT Weights / API", false, "deepseek-chat"),
        GatewayProviderSpec("demo", ModelCategory.LLM, "端侧确定性工具编排引擎", true, "Built-in", true, "mochi-demo-pipeline"),

        // 2. Text-to-Speech (TTS)
        GatewayProviderSpec("kokoro-v1.1", ModelCategory.TTS, "Kokoro-82M v1.1 中文女声", true, "Apache-2.0", true, "zf_001"),
        GatewayProviderSpec("vits-anime", ModelCategory.TTS, "VITS 二次元萌系少女声线", true, "MIT Engine / Research Weights", true, "theresa"),
        GatewayProviderSpec("melo-tts", ModelCategory.TTS, "MeloTTS 中英双语女声", true, "MIT", true, "melo_zh_en"),
        GatewayProviderSpec("edge-neural", ModelCategory.TTS, "Edge Neural 神经网络女声", false, "Free Online Reference", false, "zh-CN-XiaoyiNeural"),
        GatewayProviderSpec("android-system", ModelCategory.TTS, "Android 系统离线语音兜底", true, "System AOSP", true, "zh-CN"),

        // 3. Automatic Speech & Emotion Recognition (ASR)
        GatewayProviderSpec("sense-voice", ModelCategory.ASR, "SenseVoiceSmall 语音+情绪识别", true, "Apache-2.0", true, "sense-voice-2025-int8"),
        GatewayProviderSpec("paraformer-zh", ModelCategory.ASR, "Paraformer-zh 轻量中文识别", true, "Apache-2.0", true, "paraformer-zh-small"),
        GatewayProviderSpec("android-system", ModelCategory.ASR, "Android 系统语音识别兜底", true, "System AOSP", true, "zh-CN"),

        // 4. Multimodal Vision
        GatewayProviderSpec("vlm-openai-compat", ModelCategory.VISION, "Qwen-VL / OpenAI 多模态视觉", true, "Apache-2.0 Compatible", false, "qwen-vl"),

        // 5. Semantic Embedding
        GatewayProviderSpec("hybrid-cjk", ModelCategory.EMBEDDING, "CJK 混合特征向量嵌入", true, "MIT", true, "cjk-bigram-128d")
    )

    fun byCategory(category: ModelCategory): List<GatewayProviderSpec> =
        providers.filter { it.category == category }
}

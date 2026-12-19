package com.mochi.agent.gateway.embedding

import com.mochi.agent.core.MemoryMath

/**
 * Category 5 Gateway Contract & Default Provider: Semantic Memory Vector & Hybrid Similarity.
 * Wraps deterministic on-device CJK unigram/bigram + synonym anchor similarity while allowing
 * drop-in upgrade to remote BGE-zh / OpenAI embeddings via Model Gateway (`/v1/embedding/encode`).
 */
interface EmbeddingProvider {
    val id: String
    fun similarity(textA: String, textB: String): Double
}

class HybridCjkEmbeddingProvider : EmbeddingProvider {
    override val id: String = "hybrid-cjk"

    override fun similarity(textA: String, textB: String): Double {
        val tfA = MemoryMath.termFreq(MemoryMath.tokenize(textA))
        val tfB = MemoryMath.termFreq(MemoryMath.tokenize(textB))
        return MemoryMath.cosineSimilarity(tfA, tfB)
    }
}

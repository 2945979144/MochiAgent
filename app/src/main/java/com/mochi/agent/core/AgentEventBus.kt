package com.mochi.agent.core

import com.google.gson.Gson
import com.google.gson.GsonBuilder
import java.util.concurrent.CopyOnWriteArrayList

object JsonCodec {
    val gson: Gson = GsonBuilder()
        .serializeNulls()
        .disableHtmlEscaping()
        .create()

    fun toJson(value: Any?): String = gson.toJson(value)
}

fun interface AgentEventListener {
    fun onEvent(event: Map<String, Any?>, rawJson: String)
}

object AgentEventBus {
    private val listeners = CopyOnWriteArrayList<AgentEventListener>()

    fun subscribe(listener: AgentEventListener): () -> Unit {
        listeners.add(listener)
        return { listeners.remove(listener) }
    }

    fun emit(type: String, payload: Map<String, Any?> = emptyMap()) {
        val envelope = LinkedHashMap<String, Any?>(payload.size + 1)
        envelope["type"] = type
        envelope.putAll(payload)
        val raw = JsonCodec.toJson(envelope)
        for (listener in listeners) {
            try {
                listener.onEvent(envelope, raw)
            } catch (_: Throwable) {
                // Keep bus resilient to detached UI listeners
            }
        }
    }

    fun toast(message: String, tone: String = "info") {
        emit("toast", mapOf("message" to message, "tone" to tone))
    }
}

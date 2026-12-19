// Category 5 Gateway Client: Semantic Memory Embeddings

import { loadVoiceGatewayPrefs } from './config';

export async function encodeTextsViaGateway(texts: string[], dimensions = 128): Promise<number[][] | null> {
  const { gatewayUrl } = loadVoiceGatewayPrefs();
  try {
    const resp = await fetch(`${gatewayUrl}/v1/embedding/encode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts, dimensions }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { embeddings?: number[][] };
    return data.embeddings ?? null;
  } catch {
    return null;
  }
}

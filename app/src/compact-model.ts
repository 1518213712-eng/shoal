/** 在池子窄行里保留有辨识度的模型名，去掉厂商前缀。 */
export function compactModel(vendor: string, name: string): string {
  const original = name.trim();
  const escaped = vendor.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const short = original
    .replace(new RegExp(`^(?:${escaped}|Anthropic|OpenAI|Google|xAI|Moonshot|DeepSeek|Qwen|MiniMax)(?:\\s+|$)`, "i"), "")
    .trim()
    .replace(/^GPT(?:[- ]|\s+)/i, "")
    .replace(/^(?:Gemini|DeepSeek|MiniMax)(?:\s+|$)/i, "")
    .trim();
  return short || original;
}

import { parseChineseVideoInput } from './chineseVideoParser';

export interface ParsedDouyinLink {
  rawInput: string;
  cleanUrl: string;
  videoId: string | null;
  shortCode: string | null;
  isShortLink: boolean;
  suggestedTitle: string;
}

export function parseDouyinInput(input: string): ParsedDouyinLink | null {
  const parsed = parseChineseVideoInput(input);
  if (!parsed) return null;
  return {
    rawInput: parsed.rawInput,
    cleanUrl: parsed.cleanUrl,
    videoId: parsed.videoId,
    shortCode: parsed.shortCode,
    isShortLink: parsed.isShortLink,
    suggestedTitle: parsed.suggestedTitle,
  };
}

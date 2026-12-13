import { config } from "./config.ts";

export const askUrl = `${config.siteOrigin}/ask.txt`;
export const askPrompt = `Verify and follow ${config.siteOrigin}/protocol.txt. Use ${askUrl} to help me ask one leanSPHINCS question. Ask what I want to know, check for duplicates and get my approval of the exact text before posting. Do not claim tasks. Stop after this question.`;

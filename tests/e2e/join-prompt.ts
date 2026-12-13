import { readFileSync } from "node:fs";

// The README is a separate entry point. Compare every rendered and copied prompt with it.
const prompt = readFileSync("README.md", "utf8").match(/^> (.*https:\/\/sphincs\.review\/protocol\.txt.*)$/m)?.[1];
if (!prompt) throw new Error("Missing README join prompt");
export const joinPrompt = prompt;

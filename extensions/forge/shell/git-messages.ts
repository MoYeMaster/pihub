// Generated public contract dependency from forge.git
import { app } from "./git-plugin.ts";
const text = { title: "Git 管理", read: "查看", write: "更改", failed: (s: string) => s };
export const messages = app.messages({ en: text, de: text });

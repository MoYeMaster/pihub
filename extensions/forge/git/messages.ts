import { app } from "./plugin.ts";
const text = { title: "Git 管理", changes: "更改", read: "查看", write: "更改", failed: (s: string) => s };
export const messages = app.messages({ en: text, de: text, "zh-Hans": text });

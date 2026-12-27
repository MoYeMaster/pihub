import { app } from "./plugin.ts";
const labels = { title: "终端与进程", read: "查看", write: "操作", failed: (text: string) => text };
export const messages = app.messages({ en: labels, de: labels });

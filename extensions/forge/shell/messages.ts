import { app } from "./plugin.ts";
const labels = {
	guide: "增强版使用指南",
	title: "项目工作台",
	read: "查看",
	write: "操作",
	failed: (text: string) => text,
};
export const messages = app.messages({ en: labels, de: labels });

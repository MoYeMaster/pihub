import { spacePlugin } from "./plugin.ts";

const labels = {
	canvasTitle: "资源画布",
	deleteSelection: "删除选中的画布节点或连线",
	canvasRead: "查看画布",
	canvasWrite: "编辑节点",
	canvasError: "节点版本冲突或画布容量不足，请刷新后重试",
	kindTitle: "项目看板",
	view: "任务",
	tickRead: "查看任务",
	tickWrite: "管理任务",
	blank: "任务标题不能为空",
	full: "已达到单板 500 条任务上限",
	stale: "任务已更新或移除，请核对最新内容后重试",
};
export const messages = spacePlugin.messages({ en: labels, de: labels, "zh-Hans": labels });

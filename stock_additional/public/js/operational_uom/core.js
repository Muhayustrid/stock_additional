frappe.provide("stock_additional.operational_uom");

(() => {
	const state = globalThis.stock_additional.operational_uom;

	state.automaticRows = state.automaticRows instanceof Map ? state.automaticRows : new Map();
	state.explicitRows = state.explicitRows instanceof Map ? state.explicitRows : new Map();
	state.applyingRows = state.applyingRows instanceof Map ? state.applyingRows : new Map();
	state.pendingExplicitItemCodes ??= new Set();

	state.markAutomatic = (row) => {
		if (!row?.name) return;
		state.automaticRows.set(row.name, true);
		state.explicitRows.delete(row.name);
	};

	state.markExplicit = (row) => {
		if (!row?.name) return;
		state.explicitRows.set(row.name, true);
		state.automaticRows.delete(row.name);
	};
})();

frappe.provide("stock_additional.operational_uom");

(() => {
	const state = globalThis.stock_additional.operational_uom;

	state.automaticRows ??= new Set();
	state.explicitRows ??= new Set();
	state.applyingRows ??= new Set();
	state.pendingExplicitItemCodes ??= new Set();

	state.markAutomatic ??= (row) => {
		if (!row?.name) return;
		state.automaticRows.add(row.name);
		state.explicitRows.delete(row.name);
	};

	state.markExplicit ??= (row) => {
		if (!row?.name) return;
		state.explicitRows.add(row.name);
		state.automaticRows.delete(row.name);
	};
})();

frappe.provide("stock_additional.operational_uom");

(() => {
	const state = globalThis.stock_additional.operational_uom;

	state.automaticRows = state.automaticRows instanceof Map ? state.automaticRows : new Map();
	state.explicitRows = state.explicitRows instanceof Map ? state.explicitRows : new Map();
	state.applyingRows = state.applyingRows instanceof Map ? state.applyingRows : new Map();
	state.pendingExplicitItemCodes =
		state.pendingExplicitItemCodes instanceof Map ? state.pendingExplicitItemCodes : new Map();

	state.reservePendingExplicitItemCode = (itemCode) => {
		if (!itemCode) return;
		const token = { itemCode, consumed: false, released: false };
		const queue = state.pendingExplicitItemCodes.get(itemCode) || [];
		queue.push(token);
		state.pendingExplicitItemCodes.set(itemCode, queue);
		return token;
	};

	state.consumePendingExplicitItemCode = (itemCode) => {
		if (!itemCode) return;
		const queue = state.pendingExplicitItemCodes.get(itemCode);
		if (!queue?.length) return;
		const token = queue.shift();
		if (queue.length) state.pendingExplicitItemCodes.set(itemCode, queue);
		else state.pendingExplicitItemCodes.delete(itemCode);
		token.consumed = true;
		return token;
	};

	state.releasePendingExplicitItemCode = (token) => {
		if (!token || token.consumed || token.released) return false;
		const queue = state.pendingExplicitItemCodes.get(token.itemCode);
		if (!queue) return false;
		const index = queue.indexOf(token);
		if (index < 0) return false;
		queue.splice(index, 1);
		if (queue.length) state.pendingExplicitItemCodes.set(token.itemCode, queue);
		else state.pendingExplicitItemCodes.delete(token.itemCode);
		token.released = true;
		return true;
	};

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

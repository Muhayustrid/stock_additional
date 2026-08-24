frappe.provide("stock_additional.operational_uom");

(() => {
	const state = globalThis.stock_additional.operational_uom;

	state.automaticRows = state.automaticRows instanceof Map ? state.automaticRows : new Map();
	state.explicitRows = state.explicitRows instanceof Map ? state.explicitRows : new Map();
	state.applyingRows = state.applyingRows instanceof Map ? state.applyingRows : new Map();
	state.pendingExplicitItemCodes =
		state.pendingExplicitItemCodes instanceof Map ? state.pendingExplicitItemCodes : new Map();
	state.pendingExplicitRows =
		state.pendingExplicitRows instanceof WeakMap ? state.pendingExplicitRows : new WeakMap();

	function isWeakKey(value) {
		return value !== null && (typeof value === "object" || typeof value === "function");
	}

	function removePendingToken(token) {
		const queue = state.pendingExplicitItemCodes.get(token.itemCode);
		if (!queue) return false;

		const index = queue.indexOf(token);
		if (index < 0) return false;
		queue.splice(index, 1);
		if (queue.length) state.pendingExplicitItemCodes.set(token.itemCode, queue);
		else state.pendingExplicitItemCodes.delete(token.itemCode);
		return true;
	}

	function unbindPendingToken(token) {
		if (!token?.row) return;
		state.pendingExplicitRows.delete(token.row);
		token.row = undefined;
	}

	state.reservePendingExplicitItemCode = (itemCode) => {
		if (!itemCode) return;
		const token = { itemCode, consumed: false, released: false, row: undefined };
		const queue = state.pendingExplicitItemCodes.get(itemCode) || [];
		queue.push(token);
		state.pendingExplicitItemCodes.set(itemCode, queue);
		return token;
	};

	state.bindPendingExplicitItemCode = (row, token) => {
		if (!isWeakKey(row) || !token || token.consumed || token.released) return false;
		if (row.item_code && token.itemCode !== row.item_code) return false;

		const current = state.pendingExplicitRows.get(row);
		if (current && current !== token) return false;
		if (token.row && token.row !== row) return false;

		state.pendingExplicitRows.set(row, token);
		token.row = row;
		return true;
	};

	state.consumePendingExplicitItemCode = (row) => {
		if (!isWeakKey(row)) return;
		const token = state.pendingExplicitRows.get(row);
		if (!token || token.itemCode !== row.item_code || token.consumed || token.released) return;

		state.pendingExplicitRows.delete(row);
		token.row = undefined;
		removePendingToken(token);
		token.consumed = true;
		return token;
	};

	state.releasePendingExplicitItemCode = (token) => {
		if (!token || token.consumed || token.released) return false;
		const removed = removePendingToken(token);
		unbindPendingToken(token);
		token.released = true;
		return removed;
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

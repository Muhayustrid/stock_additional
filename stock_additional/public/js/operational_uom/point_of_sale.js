frappe.provide("stock_additional.operational_uom");

(() => {
	const state = globalThis.stock_additional.operational_uom;
	const pageAdapterMarker = Symbol.for("stock_additional.operational_uom.pos_page_adapter");
	const controllerAdapterMarker = Symbol.for("stock_additional.operational_uom.pos_controller_adapter");
	const pendingExplicitCounts = (state.pendingExplicitCounts ??= new Map());

	state.pendingExplicitItemCodes ??= new Set();

	function isExplicitPOSBarcode(item) {
		return Boolean(item?.barcode && item?.conversion_factor);
	}

	function markPending(itemCode) {
		if (!itemCode) return false;
		pendingExplicitCounts.set(itemCode, (pendingExplicitCounts.get(itemCode) || 0) + 1);
		state.pendingExplicitItemCodes.add(itemCode);
		return true;
	}

	function clearPending(itemCode) {
		if (!itemCode) return;
		const count = pendingExplicitCounts.get(itemCode) || 0;
		if (count > 1) {
			pendingExplicitCounts.set(itemCode, count - 1);
			state.pendingExplicitItemCodes.add(itemCode);
			return;
		}
		pendingExplicitCounts.delete(itemCode);
		state.pendingExplicitItemCodes.delete(itemCode);
	}

	function patchController() {
		const prototype = globalThis.erpnext?.PointOfSale?.Controller?.prototype;
		if (!prototype || prototype[controllerAdapterMarker]) return;

		const method = typeof prototype.add_item === "function" ? "add_item" : "on_cart_update";
		const originalAddItem = prototype[method];
		if (typeof originalAddItem !== "function") return;

		prototype[method] = function (...args) {
			const item = args[0]?.item;
			const itemCode = item?.item_code;
			const pending = isExplicitPOSBarcode(item) && markPending(itemCode);
			const cleanup = () => {
				if (pending) clearPending(itemCode);
			};

			let result;
			try {
				result = originalAddItem.apply(this, args);
			} catch (error) {
				cleanup();
				throw error;
			}

			if (result && typeof result.finally === "function") return result.finally(cleanup);
			cleanup();
			return result;
		};
		Object.defineProperty(prototype, controllerAdapterMarker, { value: true });
	}

	state.isExplicitPOSBarcode = isExplicitPOSBarcode;

	const page = globalThis.frappe?.pages?.["point-of-sale"];
	if (!page || typeof page.on_page_load !== "function" || page[pageAdapterMarker]) return;

	const originalPageLoad = page.on_page_load;
	page.on_page_load = function (...args) {
		const result = originalPageLoad.apply(this, args);
		globalThis.frappe.require("point-of-sale.bundle.js", patchController);
		return result;
	};
	Object.defineProperty(page, pageAdapterMarker, { value: true });
})();

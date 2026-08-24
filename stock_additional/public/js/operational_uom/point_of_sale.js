frappe.provide("stock_additional.operational_uom");

(() => {
	const state = globalThis.stock_additional.operational_uom;
	const pageAdapterMarker = Symbol.for("stock_additional.operational_uom.pos_page_adapter");
	const controllerAdapterMarker = Symbol.for("stock_additional.operational_uom.pos_controller_adapter");
	const triggerAdapterMarker = Symbol.for("stock_additional.operational_uom.pos_trigger_adapter");
	const selectorAdapterMarker = Symbol.for("stock_additional.operational_uom.pos_selector_adapter");
	const selectorInstanceMarker = Symbol.for("stock_additional.operational_uom.pos_selector_instance_adapter");
	const controllerTokens = new WeakMap();

	function isExplicitPOSBarcode(item) {
		const factor = Number(item?.conversion_factor);
		return Boolean(item?.barcode && Number.isFinite(factor) && factor > 0);
	}

	function selectedItem(selector, args) {
		const item = args?.item;
		const items = selector?.items;
		if (!item?.item_code || !Array.isArray(items)) return;

		const normalize = (value) =>
			value === undefined || value === null || value === "" || value === "undefined"
				? undefined
				: value;
		const identityFields = ["item_code", "batch_no", "serial_no", "uom", "stock_uom"];
		const matches = items.filter((candidate) =>
			identityFields.every(
				(field) => normalize(candidate?.[field]) === normalize(item[field]),
			),
		);
		return matches.length === 1 ? matches[0] : undefined;
	}

	function enrichSelectedItem(selector, args) {
		const item = selectedItem(selector, args);
		if (!isExplicitPOSBarcode(item)) return args;
		return {
			...args,
			item: {
				...args.item,
				barcode: item.barcode,
				conversion_factor: item.conversion_factor,
			},
		};
	}

	function patchItemSelector() {
		const prototype = globalThis.erpnext?.PointOfSale?.ItemSelector?.prototype;
		if (!prototype || prototype[selectorAdapterMarker]) return;

		const originalBindEvents = prototype.bind_events;
		if (typeof originalBindEvents !== "function") return;

		prototype.bind_events = function (...args) {
			if (!this[selectorInstanceMarker] && typeof this.events?.item_selected === "function") {
				const events = this.events;
				const originalItemSelected = events.item_selected;
				this.events = {
					...events,
					item_selected: (eventArgs) =>
						originalItemSelected.call(this.events, enrichSelectedItem(this, eventArgs)),
				};
				Object.defineProperty(this, selectorInstanceMarker, { value: true });
			}
			return originalBindEvents.apply(this, args);
		};
		Object.defineProperty(prototype, selectorAdapterMarker, { value: true });
	}

	function patchController() {
		const prototype = globalThis.erpnext?.PointOfSale?.Controller?.prototype;
		if (!prototype || prototype[controllerAdapterMarker]) return;

		const originalTriggerNewItemEvents = prototype.trigger_new_item_events;
		if (typeof originalTriggerNewItemEvents === "function" && !prototype[triggerAdapterMarker]) {
			prototype.trigger_new_item_events = function (itemRow, ...args) {
				const token = controllerTokens.get(this);
				if (token) state.bindPendingExplicitItemCode?.(itemRow, token);
				return originalTriggerNewItemEvents.apply(this, [itemRow, ...args]);
			};
			Object.defineProperty(prototype, triggerAdapterMarker, { value: true });
		}

		const method =
			typeof prototype.on_cart_update === "function"
				? "on_cart_update"
				: typeof prototype.add_item === "function"
					? "add_item"
					: undefined;
		const originalAddItem = method && prototype[method];
		if (typeof originalAddItem !== "function") return;

		prototype[method] = function (...args) {
			state.install_transaction_adapter?.(this.frm);
			const item = args[0]?.item;
			const itemCode = item?.item_code;
			const token =
				itemCode && isExplicitPOSBarcode(item)
				? state.reservePendingExplicitItemCode?.(itemCode)
				: undefined;
			const receiver =
				token && typeof originalTriggerNewItemEvents === "function"
					? new Proxy(this, {})
					: this;
			if (token && receiver !== this) controllerTokens.set(receiver, token);
			const cleanup = () => {
				if (receiver !== this) controllerTokens.delete(receiver);
				if (token) state.releasePendingExplicitItemCode?.(token);
			};

			let result;
			try {
				result = originalAddItem.apply(receiver, args);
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

	function patchBundle() {
		patchController();
		patchItemSelector();
	}

	state.isExplicitPOSBarcode = isExplicitPOSBarcode;

	const page = globalThis.frappe?.pages?.["point-of-sale"];
	if (!page || typeof page.on_page_load !== "function" || page[pageAdapterMarker]) return;

	const originalPageLoad = page.on_page_load;
	page.on_page_load = function (...args) {
		const result = originalPageLoad.apply(this, args);
		globalThis.frappe.require?.("point-of-sale.bundle.js", patchBundle);
		return result;
	};
	Object.defineProperty(page, pageAdapterMarker, { value: true });
})();

frappe.provide("stock_additional.operational_uom");

(() => {
	const state = globalThis.stock_additional.operational_uom;
	const selectorState = new WeakMap();
	const selectorAdapterMarker = Symbol.for("stock_additional.operational_uom.selector_adapter");

	function number(value) {
		if (value === null || value === undefined || value === "") return null;
		const result = Number(value);
		return Number.isFinite(result) ? result : null;
	}

	function escapeText(value) {
		const text = String(value ?? "");
		if (typeof frappe.utils?.escape_html === "function") return frappe.utils.escape_html(text);
		return text.replace(
			/[&<>"']/g,
			(character) =>
				({
					"&": "&amp;",
					"<": "&lt;",
					">": "&gt;",
					'"': "&quot;",
					"'": "&#39;",
				}[character])
		);
	}

	function precision() {
		const value = Number(frappe.get_precision?.("Stock Entry Detail", "qty"));
		if (Number.isFinite(value)) return value;
		return Number(frappe.boot?.sysdefaults?.float_precision) || 3;
	}

	function formatNumber(value, alwaysShowDecimals = false) {
		const digits = precision();
		if (typeof frappe.format === "function") {
			return String(
				frappe.format(
					value,
					{ fieldtype: "Float", precision: digits },
					{ inline: 1, always_show_decimals: alwaysShowDecimals }
				)
			);
		}
		return Number(value).toLocaleString("en-US", {
			minimumFractionDigits: alwaysShowDecimals ? digits : 0,
			maximumFractionDigits: digits,
		});
	}

	function trimZeros(value) {
		return value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value;
	}

	function inputValues(selector) {
		const item = selector.item || {};
		const stockUOM = item.stock_uom || item.uom;
		const serialized = Boolean(item.has_serial_no);
		const uom = serialized ? stockUOM : item.uom || stockUOM;
		let factor = serialized ? 1 : number(item.conversion_factor);

		if (!uom || !stockUOM) throw new Error("Operational UOM resolution is invalid.");
		if (factor === null && uom === stockUOM) factor = 1;
		if (factor === null || factor <= 0)
			throw new Error("Operational UOM conversion factor must be positive.");

		return { factor, serialized, stockUOM, uom, differs: uom !== stockUOM };
	}

	function dialogWarehouse(selector) {
		return (
			selector.dialog?.get_value?.("warehouse") ||
			selector.get_warehouse?.() ||
			selector.item?.warehouse ||
			selector.item?.s_warehouse ||
			selector.item?.t_warehouse
		);
	}

	function displayState(selector) {
		let current = selectorState.get(selector);
		if (!current) {
			current = { version: 0, inputReady: false, refreshing: false };
			selectorState.set(selector, current);
		}
		return current;
	}

	function setValue(selector, fieldname, value) {
		if (!selector.dialog?.fields_dict?.[fieldname]) return;
		selector.dialog.set_value(fieldname, value);
	}

	function currentStockQty(selector, operationalQty) {
		const values = inputValues(selector);
		const qty = number(operationalQty);
		if (qty === null) throw new Error("Operational quantity must be a number.");
		return qty * values.factor;
	}

	function updateStockEquivalent(selector, operationalQty) {
		const values = inputValues(selector);
		const stockQty = currentStockQty(selector, operationalQty);
		const display = `${trimZeros(formatNumber(stockQty))} ${escapeText(values.stockUOM)}`;
		setValue(selector, "qty", stockQty);
		setValue(selector, "stock_qty_equivalent", display);
		return stockQty;
	}

	function operationalFields(selector) {
		const values = inputValues(selector);
		const onchange = () => {
			const operationalQty = selector.dialog.get_value("operational_qty");
			return updateStockEquivalent(selector, operationalQty);
		};

		return [
			{
				fieldtype: "Float",
				fieldname: "operational_qty",
				label: __("Qty to Fetch ({0})", [values.uom]),
				onchange,
			},
			{
				fieldtype: "Data",
				fieldname: "operational_uom",
				label: __("Operational UOM"),
				read_only: 1,
			},
			{
				fieldtype: "Data",
				fieldname: "stock_qty_equivalent",
				label: __("Stock Qty Equivalent"),
				read_only: 1,
			},
		];
	}

	function setInitialInput(selector) {
		const current = displayState(selector);
		if (current.inputReady || !selector.dialog) return;
		const values = inputValues(selector);
		if (values.serialized) return;

		const stockQty = number(
			selector.item?.stock_qty ?? selector.item?.transfer_qty ?? selector.item?.qty
		);
		const operationalQty = Math.abs(
			number(selector.item?.qty) ?? (stockQty ?? 0) / values.factor
		);
		setValue(selector, "operational_qty", operationalQty);
		setValue(selector, "operational_uom", escapeText(values.uom));
		updateStockEquivalent(selector, operationalQty);
		current.inputReady = true;
	}

	function resolverValue(result) {
		return result?.uom ? result : result?.message || result;
	}

	function resolverArgs(selector, warehouse) {
		return { item_code: selector.item?.item_code, warehouse };
	}

	function resolveAvailability(selector, warehouse) {
		if (typeof frappe.xcall !== "function")
			return Promise.reject(new Error("Operational UOM API unavailable."));
		return Promise.resolve(
			frappe.xcall(
				"stock_additional.api.get_operational_uom",
				resolverArgs(selector, warehouse)
			)
		).then((result) => {
			const resolved = resolverValue(result);
			const factor = number(resolved?.conversion_factor);
			if (!resolved?.uom || !resolved?.stock_uom || factor === null || factor <= 0) {
				throw new Error("Operational UOM resolution is invalid.");
			}
			return resolved;
		});
	}

	function updateAvailability(selector, resolved) {
		const entries = selector.dialog?.fields_dict?.entries?.df?.data || [];
		const display = entries.map((entry) => ({
			entry,
			available: state.formatOperationalQty(entry.qty, resolved),
			uom: escapeText(resolved.uom),
		}));

		for (const update of display) {
			update.entry.operational_available_qty = update.available;
			update.entry.operational_uom = update.uom;
		}
		const current = displayState(selector);
		current.refreshing = true;
		try {
			selector.dialog.fields_dict.entries.grid?.refresh?.();
		} finally {
			current.refreshing = false;
		}
	}

	function refreshAvailability(selector) {
		const values = inputValues(selector);
		if (values.serialized || !selector.dialog) return Promise.resolve();

		const current = displayState(selector);
		const warehouse = dialogWarehouse(selector);
		const request = { warehouse, version: ++current.version };
		return resolveAvailability(selector, warehouse).then((resolved) => {
			if (
				current.version !== request.version ||
				dialogWarehouse(selector) !== request.warehouse
			)
				return;
			updateAvailability(selector, resolved);
		});
	}

	function refreshAfter(result, selector) {
		const refresh = () => refreshAvailability(selector).catch(() => undefined);
		if (result && typeof result.then === "function") {
			result.then(refresh, () => undefined);
		} else {
			refresh();
		}
		return result;
	}

	function installWarehouseHandler(selector) {
		const field = selector.dialog?.fields_dict?.warehouse?.df;
		if (!field || field[selectorAdapterMarker]) return;
		const original = field.onchange;
		field.onchange = function (...args) {
			const result = original?.apply(this, args);
			return refreshAfter(result, selector);
		};
		Object.defineProperty(field, selectorAdapterMarker, { value: true });
	}

	function installGridHandler(selector) {
		const grid = selector.dialog?.fields_dict?.entries?.grid;
		if (!grid || grid[selectorAdapterMarker]) return;
		const original = grid.refresh;
		grid.refresh = function (...args) {
			const result = original?.apply(this, args);
			if (!displayState(selector).refreshing) refreshAfter(result, selector);
			return result;
		};
		Object.defineProperty(grid, selectorAdapterMarker, { value: true });
	}

	function patchSelectorPrototype() {
		const prototype = globalThis.erpnext?.SerialBatchPackageSelector?.prototype;
		if (!prototype || prototype[selectorAdapterMarker]) return;

		const originalMake = prototype.make;
		const originalFilterFields = prototype.get_filter_fields;
		const originalTableFields = prototype.get_dialog_table_fields;
		const originalAutoData = prototype.get_auto_data;
		const originalBatchQty = prototype.get_batch_qty;
		const originalSetData = prototype.set_data;
		const originalUpdateBundleEntries = prototype.update_bundle_entries;

		if (originalFilterFields) {
			prototype.get_filter_fields = function (...args) {
				const fields = originalFilterFields.apply(this, args) || [];
				const values = inputValues(this);
				const qtyField = fields.find((field) => field.fieldname === "qty");
				if (qtyField) qtyField.hidden = values.differs && !values.serialized;
				if (
					values.serialized ||
					fields.some((field) => field.fieldname === "operational_qty")
				) {
					return fields;
				}

				const index = qtyField ? fields.indexOf(qtyField) : fields.length;
				fields.splice(index, 0, ...operationalFields(this));
				return fields;
			};
		}

		if (originalTableFields) {
			prototype.get_dialog_table_fields = function (...args) {
				const fields = originalTableFields.apply(this, args) || [];
				if (this.item?.has_serial_no || !this.item?.has_batch_no) return fields;
				if (!fields.some((field) => field.fieldname === "operational_available_qty")) {
					fields.push(
						{
							fieldtype: "Data",
							fieldname: "operational_available_qty",
							label: __("Operational Available Qty"),
							read_only: 1,
							in_list_view: 1,
						},
						{
							fieldtype: "Data",
							fieldname: "operational_uom",
							label: __("Operational UOM"),
							read_only: 1,
							in_list_view: 1,
						}
					);
				}
				return fields;
			};
		}

		if (originalMake) {
			prototype.make = function (...args) {
				const result = originalMake.apply(this, args);
				installWarehouseHandler(this);
				installGridHandler(this);
				Promise.resolve()
					.then(() => {
						setInitialInput(this);
						return refreshAvailability(this);
					})
					.catch(() => undefined);
				return result;
			};
		}

		if (originalAutoData) {
			prototype.get_auto_data = function (...args) {
				return refreshAfter(originalAutoData.apply(this, args), this);
			};
		}

		if (originalBatchQty) {
			prototype.get_batch_qty = function (batchNo, callback, ...args) {
				const wrappedCallback = (...callbackArgs) => {
					const callbackResult = callback?.(...callbackArgs);
					refreshAfter(callbackResult, this);
					return callbackResult;
				};
				return originalBatchQty.call(this, batchNo, wrappedCallback, ...args);
			};
		}

		if (originalSetData) {
			prototype.set_data = function (...args) {
				return refreshAfter(originalSetData.apply(this, args), this);
			};
		}

		if (originalUpdateBundleEntries) {
			prototype.update_bundle_entries = function (...args) {
				const operationalQty = this.dialog?.get_value?.("operational_qty");
				if (!inputValues(this).serialized && operationalQty !== undefined) {
					updateStockEquivalent(this, operationalQty);
				}
				return originalUpdateBundleEntries.apply(this, args);
			};
		}

		Object.defineProperty(prototype, selectorAdapterMarker, { value: true });
	}

	state.install_selector_adapter = () => {
		patchSelectorPrototype();
		return globalThis.erpnext?.SerialBatchPackageSelector;
	};

	patchSelectorPrototype();
})();

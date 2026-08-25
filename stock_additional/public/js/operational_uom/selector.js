frappe.provide("stock_additional.operational_uom");

(() => {
	const state = globalThis.stock_additional.operational_uom;
	const selectorState = new WeakMap();
	const selectorAdapterMarker = Symbol.for("stock_additional.operational_uom.selector_adapter");
	const dialogAdapterMarker = Symbol("stock_additional.operational_uom.dialog_adapter");
	const refreshPromiseMarker = Symbol("stock_additional.operational_uom.refresh_promise");
	const autoDataMethod =
		"erpnext.stock.doctype.serial_and_batch_bundle.serial_and_batch_bundle.get_auto_data";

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
			selector.item?.rejected_warehouse ||
			selector.item?.warehouse ||
			selector.item?.s_warehouse ||
			selector.item?.t_warehouse
		);
	}

	function displayState(selector) {
		let current = selectorState.get(selector);
		if (!current) {
			current = {
				version: 0,
				inputReady: false,
				refreshing: false,
				ready: false,
				error: null,
				pending: new Set(),
				autoGeneration: 0,
			};
			selectorState.set(selector, current);
		}
		return current;
	}

	function rememberError(selector, error) {
		const current = displayState(selector);
		current.ready = false;
		current.error = error;
	}

	function trackPending(selector, result) {
		if (!result || typeof result.then !== "function") return result;

		const current = displayState(selector);
		const pending = Promise.resolve(result);
		current.pending.add(pending);
		pending.then(
			() => current.pending.delete(pending),
			() => current.pending.delete(pending)
		);
		return result;
	}

	async function waitForPending(selector) {
		const current = displayState(selector);
		while (current.pending.size) {
			await Promise.all([...current.pending]);
		}
	}

	async function waitUntilReady(selector) {
		await waitForPending(selector);
		const current = displayState(selector);
		if (!current.ready) {
			throw current.error || new Error("Operational UOM selector is not ready.");
		}
	}

	function setValue(selector, fieldname, value) {
		if (!selector.dialog?.fields_dict?.[fieldname]) return;
		return selector.dialog.set_value(fieldname, value);
	}

	function currentStockQty(selector, operationalQty) {
		const values = inputValues(selector);
		const qty = number(operationalQty);
		if (qty === null || qty <= 0) throw new Error("Operational quantity must be positive.");
		return qty * values.factor;
	}

	function updateStockEquivalent(selector, operationalQty) {
		const values = inputValues(selector);
		const stockQty = currentStockQty(selector, operationalQty);
		const display = `${trimZeros(formatNumber(stockQty))} ${escapeText(values.stockUOM)}`;
		const pending = [
			setValue(selector, "qty", stockQty),
			setValue(selector, "stock_qty_equivalent", display),
		].filter((result) => result && typeof result.then === "function");
		if (!pending.length) return stockQty;
		return Promise.all(pending).then(() => stockQty);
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
			selector.item?.is_rejected
				? selector.item?.rejected_qty
				: selector.item?.stock_qty ?? selector.item?.transfer_qty ?? selector.item?.qty
		);
		const operationalQty = Math.abs(
			selector.item?.is_rejected
				? (stockQty ?? 0) / values.factor
				: number(selector.item?.qty) ?? (stockQty ?? 0) / values.factor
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
		let request;
		try {
			request = frappe.xcall(
				"stock_additional.api.get_operational_uom",
				resolverArgs(selector, warehouse),
				"GET"
			);
		} catch (error) {
			return Promise.reject(error);
		}
		return Promise.resolve(request).then((result) => {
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
		const current = displayState(selector);
		let values;
		try {
			values = inputValues(selector);
		} catch (error) {
			rememberError(selector, error);
			return Promise.reject(error);
		}
		if (values.serialized || !selector.dialog) {
			current.ready = true;
			current.error = null;
			return Promise.resolve();
		}

		current.ready = false;
		current.error = null;
		const warehouse = dialogWarehouse(selector);
		const request = { warehouse, version: ++current.version };
		const operation = resolveAvailability(selector, warehouse).then(
			(resolved) => {
				if (
					current.version !== request.version ||
					dialogWarehouse(selector) !== request.warehouse
				)
					return;
				updateAvailability(selector, resolved);
				current.ready = true;
				current.error = null;
			},
			(error) => {
				if (
					current.version === request.version &&
					dialogWarehouse(selector) === request.warehouse
				) {
					rememberError(selector, error);
				}
				throw error;
			}
		);
		trackPending(selector, operation);
		return operation;
	}

	function refreshAfter(result, selector) {
		if (result?.[refreshPromiseMarker]) return result;
		const operation = Promise.resolve(result)
			.then(() => refreshAvailability(selector))
			.catch((error) => {
				rememberError(selector, error);
				throw error;
			});
		trackPending(selector, operation);
		Object.defineProperty(operation, refreshPromiseMarker, { value: true });
		return operation;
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

	function installDialogHandler(selector) {
		const dialog = selector.dialog;
		if (!dialog || dialog[dialogAdapterMarker]) return;

		const original = dialog.set_value;
		if (typeof original !== "function") return;
		dialog.set_value = function (...args) {
			const result = original.apply(this, args);
			trackPending(selector, result);
			return result;
		};
		Object.defineProperty(dialog, dialogAdapterMarker, { value: true });
	}

	function makeWithDialogTracking(selector, callback) {
		const Dialog = globalThis.frappe?.ui?.Dialog;
		const prototype = Dialog?.prototype;
		const original = prototype?.set_value;
		if (typeof original !== "function") return callback();

		prototype.set_value = function (...args) {
			const result = original.apply(this, args);
			if (selector.dialog === this) trackPending(selector, result);
			return result;
		};
		try {
			return callback();
		} finally {
			prototype.set_value = original;
		}
	}

	function guardedAutoData(selector, original, args) {
		const current = displayState(selector);
		const request = {
			generation: ++current.autoGeneration,
			warehouse: dialogWarehouse(selector),
		};
		const originalCall = globalThis.frappe?.call;
		let callbackPromise;
		let callbackResolve;
		let callbackReject;
		let callbackCalled = false;

		if (typeof originalCall === "function") {
			globalThis.frappe.call = function (options, ...callArgs) {
				if (
					!options ||
					options.method !== autoDataMethod ||
					typeof options.callback !== "function"
				) {
					return originalCall.call(this, options, ...callArgs);
				}

				callbackPromise = new Promise((resolve, reject) => {
					callbackResolve = resolve;
					callbackReject = reject;
				});
				const callback = options.callback;
				const wrappedOptions = {
					...options,
					callback: (result) => {
						callbackCalled = true;
						if (
							current.autoGeneration !== request.generation ||
							dialogWarehouse(selector) !== request.warehouse
						) {
							callbackResolve();
							return;
						}

						try {
							callbackResolve(callback(result));
						} catch (error) {
							callbackReject(error);
						}
					},
				};
				const callResult = originalCall.call(this, wrappedOptions, ...callArgs);
				if (callResult && typeof callResult.then === "function") {
					Promise.resolve(callResult).catch((error) => {
						if (!callbackCalled) callbackReject(error);
					});
				}
				return callResult;
			};
		}

		let result;
		try {
			result = original.apply(selector, args);
		} finally {
			if (typeof originalCall === "function") globalThis.frappe.call = originalCall;
		}

		if (!callbackPromise) return result;
		const resultPromise =
			result && typeof result.then === "function"
				? Promise.resolve(result)
				: Promise.resolve();
		return Promise.all([resultPromise, callbackPromise]).then(([value]) => value);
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
				const result = makeWithDialogTracking(this, () => originalMake.apply(this, args));
				installDialogHandler(this);
				installWarehouseHandler(this);
				installGridHandler(this);
				const initialization = Promise.resolve()
					.then(() => {
						setInitialInput(this);
						return refreshAvailability(this);
					})
					.catch((error) => {
						rememberError(this, error);
						throw error;
					});
				trackPending(this, initialization);
				return result;
			};
		}

		if (originalAutoData) {
			prototype.get_auto_data = function (...args) {
				return refreshAfter(guardedAutoData(this, originalAutoData, args), this);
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
				let values;
				try {
					values = inputValues(this);
					const operationalQty = this.dialog?.get_value?.("operational_qty");
					if (!values.serialized && operationalQty !== undefined) {
						updateStockEquivalent(this, operationalQty);
					}
				} catch (error) {
					return Promise.reject(error);
				}

				return waitUntilReady(this).then(() =>
					originalUpdateBundleEntries.apply(this, args)
				);
			};
		}

		Object.defineProperty(prototype, selectorAdapterMarker, { value: true });
	}

	function patchSelectorConstructor() {
		const Original = globalThis.erpnext?.SerialBatchPackageSelector;
		if (!Original || Original[selectorAdapterMarker]) return;
		const Wrapped = function (frm, item, callback, ...args) {
			const wrappedCallback = (r) => {
					if (r && typeof r.total_qty === "number" && item?.item_code) {
					const factor = Number(item.conversion_factor) || 1;
					if (item.uom && item.stock_uom && item.uom !== item.stock_uom && factor !== 1 && factor > 0) {
						const stockTotal = Math.abs(r.total_qty);
						const operationalTotal = stockTotal / factor;
						const signedOperational = r.total_qty < 0 ? -operationalTotal : operationalTotal;
						r = { ...r, total_qty: signedOperational };
					}
				}
				return callback?.(r);
			};
			return new Original(frm, item, wrappedCallback, ...args);
		};
		Wrapped.prototype = Original.prototype;
		Object.setPrototypeOf(Wrapped, Original);
		Object.defineProperty(Wrapped, selectorAdapterMarker, { value: true });
		globalThis.erpnext.SerialBatchPackageSelector = Wrapped;
	}

	function patchShowSelector() {
		const original = globalThis.erpnext?.show_serial_batch_selector;
		if (!original || original[selectorAdapterMarker]) return;
		globalThis.erpnext.show_serial_batch_selector = function (
			frm,
			item_row,
			callback,
			on_close,
			show_dialog
		) {
			const wrappedCallback = (r) => {
					if (r && typeof r.total_qty === "number" && item_row?.item_code) {
					const factor = Number(item_row.conversion_factor) || 1;
					if (
						item_row.uom &&
						item_row.stock_uom &&
						item_row.uom !== item_row.stock_uom &&
						factor !== 1 &&
						factor > 0
					) {
						const stockTotal = Math.abs(r.total_qty);
						const operationalTotal = stockTotal / factor;
						const signedOperational =
							r.total_qty < 0 ? -operationalTotal : operationalTotal;
						// ponytail: keep bundle Stock total, convert qty field to operational
						r = { ...r, total_qty: signedOperational };
					}
				}
				return callback?.(r);
			};
			return original.call(this, frm, item_row, wrappedCallback, on_close, show_dialog);
		};
		Object.defineProperty(globalThis.erpnext.show_serial_batch_selector, selectorAdapterMarker, {
			value: true,
		});
	}

	state.install_selector_adapter = () => {
		patchSelectorPrototype();
		patchSelectorConstructor();
		patchShowSelector();
		return globalThis.erpnext?.SerialBatchPackageSelector;
	};

	patchSelectorPrototype();
	patchSelectorConstructor();
	patchShowSelector();
})();

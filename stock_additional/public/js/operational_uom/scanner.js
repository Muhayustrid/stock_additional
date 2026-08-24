frappe.provide("stock_additional.operational_uom");

(() => {
	const state = globalThis.stock_additional.operational_uom;
	const invocationScans = new WeakMap();
	const rowScans = new WeakMap();
	const scannerAdapterMarker = Symbol.for("stock_additional.operational_uom.scanner_adapter");

	function isWeakKey(value) {
		return value !== null && (typeof value === "object" || typeof value === "function");
	}

	function hasPositiveConversionFactor(value) {
		const factor = Number(value);
		return Number.isFinite(factor) && factor > 0;
	}

	function hasExplicitBarcodeData(data) {
		return Boolean(
			data?.item_code &&
			data?.barcode &&
			hasPositiveConversionFactor(data?.conversion_factor),
		);
	}

	function releaseScan(scan) {
		if (scan.token) state.releasePendingExplicitItemCode?.(scan.token);
	}

	function childRow(frm, scanner) {
		const tableName = scanner?.items_table_name || "items";
		const grid = frm?.fields_dict?.[tableName]?.grid;
		const selected = grid?.get_selected_children?.() || [];
		const candidates = [
			...selected,
			frm?.open_grid_row?.doc,
			frm?.open_grid_row,
			frm?.cur_grid?.grid_row?.doc,
			frm?.cur_grid?.grid_row,
			frm?.cur_grid?.doc,
			grid?.open_grid_row?.doc,
			grid?.open_grid_row,
		].filter(Boolean);

		const rows = grid?.grid_rows || [];
		candidates.push(
			...rows
				.filter((row) => row?.is_open || row?.opened || row?.editing)
				.map((row) => row.doc || row),
		);
		if (!candidates.length && rows.length === 1) {
			candidates.push(rows[0]?.doc || rows[0]);
		}

		return candidates.find(Boolean);
	}

	function contextWarehouse(frm, scanner) {
		const doc = frm?.doc || {};
		if (doc.last_scanned_warehouse) return doc.last_scanned_warehouse;

		const warehouseField = scanner?.get_warehouse_field?.();
		const row = childRow(frm, scanner);
		if (warehouseField && row?.[warehouseField]) return row[warehouseField];

		return doc.set_warehouse;
	}

	function patchScannerPrototype() {
		const prototype = globalThis.erpnext?.utils?.BarcodeScanner?.prototype;
		if (!prototype || prototype[scannerAdapterMarker]) return;

		const originalScanApiCall = prototype.scan_api_call;
		const originalUpdateTable = prototype.update_table;
		const originalSetBarcodeUOM = prototype.set_barcode_uom;

		if (originalScanApiCall) {
			prototype.scan_api_call = function (input, callback) {
				const originalCall = globalThis.frappe?.call;
				if (typeof originalCall !== "function") {
					return originalScanApiCall.apply(this, arguments);
				}

				const frm = this.frm;
				const scanner = this;
				globalThis.frappe.call = function (options, ...rest) {
					const ctx = options?.args?.ctx;
					if (ctx && typeof ctx === "object" && !Array.isArray(ctx)) {
						options = {
							...options,
							args: {
								...options.args,
								ctx: {
									...ctx,
									operational_warehouse: contextWarehouse(frm, scanner),
									operational_doctype: frm?.doctype || frm?.doc?.doctype,
								},
							},
						};
					}
					return originalCall.call(this, options, ...rest);
				};

				try {
					return originalScanApiCall.apply(this, arguments);
				} finally {
					globalThis.frappe.call = originalCall;
				}
			};
		}

		if (originalUpdateTable) {
			prototype.update_table = function (data) {
				const scan = {
					data: data || {},
					token: hasExplicitBarcodeData(data)
						? state.reservePendingExplicitItemCode?.(data.item_code)
						: undefined,
				};
				const receiver = new Proxy(this, {});
				invocationScans.set(receiver, scan);
				const cleanup = () => {
					invocationScans.delete(receiver);
					releaseScan(scan);
				};

				let result;
				try {
					result = originalUpdateTable.apply(receiver, arguments);
				} catch (error) {
					cleanup();
					throw error;
				}

				if (result && typeof result.finally === "function") {
					return result.finally(cleanup);
				}
				cleanup();
				return result;
			};
		}

		const originalSetBarcode = prototype.set_barcode;
		if (originalSetBarcode) {
			prototype.set_barcode = function (row, barcode) {
				const pending = invocationScans.get(this);
				if (isWeakKey(row)) rowScans.delete(row);
				if (pending?.token) state.bindPendingExplicitItemCode?.(row, pending.token);
				return originalSetBarcode.apply(this, arguments);
			};
		}

		const originalSetBatchNo = prototype.set_batch_no;
		if (originalSetBatchNo) {
			prototype.set_batch_no = function (row, batchNo) {
				if (batchNo && isWeakKey(row)) rowScans.set(row, { batch_no: batchNo });
				return originalSetBatchNo.apply(this, arguments);
			};
		}

		if (originalSetBarcodeUOM) {
			prototype.set_barcode_uom = function (row, uom) {
				const invocation = invocationScans.get(this);
				const data = invocation?.data || rowScans.get(row);
				if (uom && invocation?.token) {
					state.markExplicit(row);
				} else if (uom && data?.batch_no) {
					state.markAutomatic(row);
				}
				const applying = Boolean(row?.name && uom && data);
				if (applying) state.applyingRows.set(row.name, true);
				const cleanup = () => {
					if (applying) state.applyingRows.delete(row.name);
					rowScans.delete(row);
				};

				let result;
				try {
					result = originalSetBarcodeUOM.apply(this, arguments);
				} catch (error) {
					cleanup();
					throw error;
				}

				if (result && typeof result.finally === "function") {
					return result.finally(cleanup);
				}
				cleanup();
				return result;
			};
		}

		Object.defineProperty(prototype, scannerAdapterMarker, { value: true });
	}

	state.contextWarehouse = contextWarehouse;
	state.install_scanner_adapter = (frm) => {
		patchScannerPrototype();
		return frm?.barcode_scanner;
	};

	patchScannerPrototype();
})();

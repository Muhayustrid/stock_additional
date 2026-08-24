frappe.provide("stock_additional.operational_uom");

(() => {
	const state = globalThis.stock_additional.operational_uom;
	const activeScans = new WeakMap();
	const scannerAdapterMarker = Symbol.for("stock_additional.operational_uom.scanner_adapter");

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
				activeScans.set(this, data || {});
				let result;
				try {
					result = originalUpdateTable.apply(this, arguments);
				} catch (error) {
					activeScans.delete(this);
					throw error;
				}

				if (result && typeof result.finally === "function") {
					return result.finally(() => activeScans.delete(this));
				}
				activeScans.delete(this);
				return result;
			};
		}

		if (originalSetBarcodeUOM) {
			prototype.set_barcode_uom = function (row, uom) {
				const data = activeScans.get(this);
				if (uom && data?.barcode) {
					state.markExplicit(row);
				} else if (uom && data?.batch_no) {
					state.markAutomatic(row);
				}
				return originalSetBarcodeUOM.apply(this, arguments);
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

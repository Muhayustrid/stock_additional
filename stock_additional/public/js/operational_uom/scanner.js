frappe.provide("stock_additional.operational_uom");

(() => {
	const state = globalThis.stock_additional.operational_uom;
	const pendingScans = new WeakMap();
	const rowScans = new WeakMap();
	const scannerAdapterMarker = Symbol.for("stock_additional.operational_uom.scanner_adapter");

	function isWeakKey(value) {
		return value !== null && (typeof value === "object" || typeof value === "function");
	}

	function rememberRowScan(row, data) {
		if (!isWeakKey(row) || !data) return;

		const scan = rowScans.get(row) || {};
		if (data.item_code) scan.item_code = data.item_code;
		if (data.barcode) scan.barcode = data.barcode;
		if (data.batch_no) scan.batch_no = data.batch_no;
		if (data.conversion_factor !== undefined) scan.conversion_factor = data.conversion_factor;
		if (data.pendingExplicitToken) scan.pendingExplicitToken = data.pendingExplicitToken;
		rowScans.set(row, scan);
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

	function matchingPendingScan(scanner, row) {
		const scans = pendingScans.get(scanner);
		if (!scans || !isWeakKey(row)) return;

		for (const scan of scans) {
			const data = scan.data;
			if (
				(data.barcode && row.barcode === data.barcode) ||
				(data.batch_no && row.batch_no === data.batch_no)
			) {
				return data;
			}
		}
	}

	function pendingBarcodeScan(scanner, barcode) {
		const scans = pendingScans.get(scanner);
		if (!scans || !barcode) return;

		for (const scan of scans) {
			if (scan.data?.barcode === barcode && !scan.row) return scan;
		}
	}

	function rowScan(row) {
		if (!isWeakKey(row)) return;
		if (row.barcode) return { barcode: row.barcode };
		if (row.batch_no) return { batch_no: row.batch_no };
	}

	function removePendingScan(scanner, scan) {
		const scans = pendingScans.get(scanner);
		if (!scans) return;

		if (scan.token) state.releasePendingExplicitItemCode?.(scan.token);
		scans.delete(scan);
		if (!scans.size) pendingScans.delete(scanner);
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
				let scans = pendingScans.get(this);
				if (!scans) {
					scans = new Set();
					pendingScans.set(this, scans);
				}
				scans.add(scan);

				let result;
				try {
					result = originalUpdateTable.apply(this, arguments);
				} catch (error) {
					removePendingScan(this, scan);
					throw error;
				}

				if (result && typeof result.finally === "function") {
					return result.finally(() => removePendingScan(this, scan));
				}
				removePendingScan(this, scan);
				return result;
			};
		}

		const originalSetBarcode = prototype.set_barcode;
		if (originalSetBarcode) {
			prototype.set_barcode = function (row, barcode) {
				const scans = pendingScans.get(this);
				const pending =
					(scans &&
						isWeakKey(row) &&
						[...scans].find(
							(scan) => scan.row === row && scan.data?.barcode === barcode,
						)) ||
					pendingBarcodeScan(this, barcode);
				const data = pending?.data;
				if (isWeakKey(row)) {
					rowScans.delete(row);
					if (pending) pending.row = row;
				}
				if (pending?.token) state.bindPendingExplicitItemCode?.(row, pending.token);
				if (barcode) {
					rememberRowScan(row, {
						...(data || {}),
						barcode,
						pendingExplicitToken: pending?.token,
					});
				}
				return originalSetBarcode.apply(this, arguments);
			};
		}

		const originalSetBatchNo = prototype.set_batch_no;
		if (originalSetBatchNo) {
			prototype.set_batch_no = function (row, batchNo) {
				if (batchNo) rememberRowScan(row, { batch_no: batchNo });
				return originalSetBatchNo.apply(this, arguments);
			};
		}

		if (originalSetBarcodeUOM) {
			prototype.set_barcode_uom = function (row, uom) {
				const data = rowScans.get(row) || matchingPendingScan(this, row) || rowScan(row);
				if (data) rememberRowScan(row, data);
				if (uom && data?.barcode) {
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

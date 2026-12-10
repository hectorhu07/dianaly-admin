import SortableTable from '../components/SortableTable.jsx';
import React, {useEffect, useMemo, useState} from 'react';
import {X} from 'lucide-react';
import {CSV_ENCODINGS, parseInventoryCsv} from './inventory-csv.mjs';

export default function InventoryImportModal({file, close, save}) {
  const [bytes, setBytes] = useState(null);
  const [encoding, setEncoding] = useState('auto');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    file.arrayBuffer().then(buffer => {
      if (current) setBytes(new Uint8Array(buffer));
    }).catch(() => {
      if (current) setError('No se pudo leer el archivo seleccionado.');
    });
    return () => { current = false; };
  }, [file]);

  const preview = useMemo(() => {
    if (!bytes) return null;
    try {
      return parseInventoryCsv(bytes, encoding);
    } catch (cause) {
      return {error:cause.message};
    }
  }, [bytes, encoding]);

  async function submit(event) {
    event.preventDefault();
    if (busy || !preview?.items) return;
    setBusy(true);
    setError('');
    try {
      await save(preview.items);
      close();
    } catch (cause) {
      setError(cause.message || 'No se pudo importar el inventario.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="modal-backdrop" onMouseDown={event => event.target === event.currentTarget && !busy && close()}>
    <form className="product-modal inventory-import-modal" onSubmit={submit}>
      <div className="modal-head">
        <div><h2>Importar inventario</h2><p>{file.name}</p></div>
        <button type="button" className="icon-btn" disabled={busy} onClick={close} aria-label="Cerrar"><X size={18}/></button>
      </div>
      <div className="inventory-import-body">
        <label>Codificación del CSV
          <select value={encoding} disabled={busy} onChange={event => {setEncoding(event.target.value); setError('');}}>
            {CSV_ENCODINGS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {preview?.items && <>
          <p>{preview.items.length} productos · {CSV_ENCODINGS.find(([value]) => value === preview.encoding)?.[1]}</p>
          <p>Revisa la ñ, los acentos y los códigos antes de importar. Si el texto se ve diferente al original, cambia la codificación.</p>
          <div className="table-wrap"><SortableTable>
            <thead><tr><th>PRODUCTO</th><th>MARCA</th><th>SKU</th><th>CÓDIGO DE BARRAS</th><th>PRECIO</th></tr></thead>
            <tbody>{preview.items.slice(0, 10).map((row, index) => <tr key={index}>
              <td>{row.name}</td><td>{row.brand}</td><td>{row.sku}</td><td>{row.barcode}</td><td>{row.price}</td>
            </tr>)}</tbody>
          </SortableTable></div>
          {preview.items.length > 10 && <small>Vista previa de los primeros 10 productos.</small>}
        </>}
        {!bytes && !error && <p>Leyendo archivo…</p>}
        {(error || preview?.error) && <div className="form-error" role="alert">{error || preview.error}</div>}
      </div>
      <div className="modal-actions">
        <button type="button" className="outline-btn" disabled={busy} onClick={close}>Cancelar</button>
        <button type="submit" className="pink-btn" disabled={busy || !preview?.items}>{busy ? 'Importando…' : 'Importar productos'}</button>
      </div>
    </form>
  </div>;
}

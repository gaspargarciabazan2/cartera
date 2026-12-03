# Mi cartera

Tablero estático de cartera para GitHub Pages. Muestra valuación, PPC en USD y rendimiento en USD MEP, en pesos y en pesos ajustados por inflación, con **precios en vivo**.

- Precios: [data912.com](https://data912.com) (CEDEARs, acciones y ONs de BYMA, 24hs). Se refrescan cada 60 s.
- Dólar MEP: [dolarapi.com](https://dolarapi.com). Si falla, usa AL30/AL30D. Si eso también falla, usa `mep_manual`.
- Si un activo no tiene precio en vivo, usa `precio_manual` y lo marca con ○.

## Publicar

1. Creá un repo nuevo y subí `index.html`, `app.js`, `style.css`, `portfolio.example.json` y `.nojekyll`.
2. En **Settings → Pages**, elegí la rama `main` y la carpeta `/ (root)`.
3. Entrá a `https://<tu-usuario>.github.io/<repo>/` y tocá **Cargar cartera** para elegir tu `mi-cartera.json`.

## Privacidad

GitHub Pages es **público**, aunque el repo sea privado. Por eso tu cartera **no va en el repo**: se carga desde tu archivo y queda guardada solo en el `localStorage` de ese navegador. En otro dispositivo, cargala de nuevo.

Si igual querés que se cargue sola, subila como `portfolio.json` a la raíz del repo, pero cualquiera con el link va a poder verla.

## Formato de `mi-cartera.json`

```json
{
  "nombre": "Mi cartera",
  "mep_manual": 1657.25,
  "ipc_mensual": { "2026-01": 2.9, "2026-11": 2.0 },
  "ipc_estimados": ["2026-11"],
  "lotes": [
    { "ticker": "MELI", "mercado": "cedear", "broker": "Broker 2", "tipo": "CEDEAR",
      "fecha": "2026-02-27", "cantidad": 136, "costo_ars": 2936240, "mep_compra": 1422.03, "precio_manual": 22590 }
  ],
  "cerradas": [
    { "activo": "SPY", "broker": "Broker 2", "entrada": "2026-03-31", "salida": "2026-04-16",
      "invertido_ars": 10324480, "cobrado_ars": 11085300, "invertido_usd": 7206.6, "cobrado_usd": 7858.3 }
  ]
}
```

- `mercado`: `cedear`, `stock` (acciones argentinas) o `corp` (ONs, ticker en pesos terminado en O, por ejemplo `YM44O`).
- `costo_ars`: lo que pagaste con comisiones. `mep_compra`: MEP de ese día.
- ONs: `precio_manual` va cada 100 VN, igual que cotiza en BYMA.
- Cada mes, cargá el IPC nuevo del INDEC en `ipc_mensual` y sacalo de `ipc_estimados`.

No es asesoramiento financiero.

# 🏠 Haus-STL-Splitter

Eine reine Browser-Webapp (GitHub Pages), die ein **Haus als `.stl`** entgegennimmt
und es in **druckfertige Einzelteile** aufteilt:

- **Stockwerke** – jedes Stockwerk bekommt einen eigenen **Boden** und eine **Decke**.
  Die Decke eines Stockwerks ist gleichzeitig der **Boden des nächsten** Stockwerks,
  sodass sich die Teile sauber stapeln und verkleben lassen.
- **Dach** – wird in **zwei flach liegende Hälften** zerlegt, die ohne Stützmaterial
  gedruckt und anschließend **am First verklebt** werden.

Alles läuft **lokal im Browser** – es werden keine Dateien hochgeladen.

## Bedienung

1. STL-Datei per Drag & Drop oder Klick laden.
2. **Hoch-Achse** wählen (Standard: Z – die Achse, entlang der die Stockwerke gestapelt sind).
3. **Anzahl Stockwerke** festlegen und einstellen, ab welcher Höhe das **Dach** beginnt.
   Schnitt-Höhen lassen sich bei Bedarf manuell feinjustieren.
4. **„Aufteilen“** klicken – die Teile erscheinen farbig in der 3D-Vorschau
   (mit Explosions-Regler).
5. Einzelne Teile als STL oder **alle als ZIP** herunterladen.

## Technik

- Statische Seite, keine Build-Schritte. [Three.js](https://threejs.org/) per CDN-Importmap.
- STL-Import (ASCII + Binär) und Binär-Export in reinem JavaScript.
- Schneiden über ebenenweises Clipping der Dreiecke; die Schnittflächen werden
  als **massive Kappen** geschlossen (`THREE.ShapeUtils.triangulateShape`),
  damit jedes Teil wasserdicht und verklebbar ist.
- Dachhälften werden über ihre dominante Flächen-Normale flach auf die Druckplatte gedreht.

### Dateien

| Datei | Aufgabe |
|-------|---------|
| `index.html` / `css/style.css` | Oberfläche |
| `js/stl.js` | STL parsen & exportieren |
| `js/slicer.js` | Ebenen-Clipping + Kappen (Boden/Decke) |
| `js/roof.js` | Dach am First teilen & flach legen |
| `js/viewer.js` | 3D-Vorschau (Three.js) |
| `js/app.js` | Ablaufsteuerung / UI |

## Deployment (GitHub Pages)

Der Workflow `.github/workflows/pages.yml` veröffentlicht die Seite automatisch.
In den **Repository-Einstellungen → Pages** als Quelle **„GitHub Actions“** wählen.
Danach ist die App unter `https://<user>.github.io/<repo>/` erreichbar.

Alternativ in den Pages-Einstellungen einfach „Deploy from a branch“ mit dem
Repo-Stammverzeichnis wählen – die Seite besteht nur aus statischen Dateien.

> Hinweis: Eine STL enthält keine Einheiten. Die angezeigten Maße entsprechen den
> Modelleinheiten der Datei (meist mm). Vor dem Druck im Slicer die Größe prüfen.

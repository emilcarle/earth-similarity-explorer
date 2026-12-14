# AlphaEarth Similarity Explorer

> Work in progress.

A web page for exploring similarity in Google's AlphaEarth satellite embeddings. Click a place in the study area, and every place whose embedding is similar enough gets highlighted; a slider sets the similarity threshold. A 3D view shows the same pixels as a point cloud on the embeddings' first three principal components.

## Data sources and licenses

The code is released under the [MIT License](LICENSE). The data comes from third parties and keeps their licenses:

| Data | Source | Use | License | Attribution |
| --- | --- | --- | --- | --- |
| Satellite embeddings and data derived from them | AlphaEarth Foundations Satellite Embedding, `GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL`, 2024, read through Earth Engine | Search, codebook, point cloud. Derived data is published in the releases | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | The AlphaEarth Foundations Satellite Embedding dataset is produced by Google and Google DeepMind. |
| True-color imagery on the map | [EOxCloudless](https://cloudless.eox.at) Sentinel-2 cloudless 2024, EOX's tile service | Drawn by the web page from EOX, not stored or redistributed | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), [noncommercial use](https://cloudless.eox.at/license-non-commercial) | EOxCloudless <https://cloudless.eox.at> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024) |
| Study-area boundaries | OpenStreetMap administrative boundaries, in `inputs/boundaries/` | The area's outline | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | © OpenStreetMap contributors |
| Land cover | [LBM-DE 2024](https://gdz.bkg.bund.de/index.php/default/digitale-geodaten/digitale-landschaftsmodelle/digitales-landbedeckungsmodell-deutschland-stand-2024-lbm-de.html) (BKG), as its own classes and as CORINE classes | Label classes: their means, signatures and quality are published in the releases | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | © BKG (2026) CC BY 4.0, Datenquellen: <https://sgx.geodatenzentrum.de/web_public/gdz/datenquellen/datenquellen_lbm-de2024.pdf> |
| Crop types | [Thünen crop type map 2024](https://doi.org/10.5281/zenodo.17197830), 10 m raster, v302 | Label classes, as above | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Agricultural land use (raster) (2024) (Version v302) © 2025 by Tetteh, G. O., Schwieder, M., Blickensdoerfer, L., Gocht, A., & Erasmi, S., licensed under CC BY 4.0. Funded within the MonViA project. |

Changes to the label maps: LBM-DE was clipped to the study area, reprojected to WGS 84 (EPSG:4326) and reduced to one class code per polygon; the crop type map was clipped to the study area and resampled (nearest neighbour) onto its 10 m embedding grid. Each label set's YAML file in `inputs/labels/` records its source, license, attribution and changes, and the web page's About panel shows them.

![MetaFold – Capture. Find. Connect.](assets/MetafoldGrafikPurple.png)

<h1>MetaFold<br/><sub>Capture. Find. Connect.</sub></h1>

**MetaFold turns messy experiment folders into smart, AI-ready research data — in seconds.**  
Create structured project folders from customizable templates that automatically capture your experimental details (metadata) and link related experiments together. MetaFold also connects seamlessly with tools you already use in the lab, such as OMERO and eLabFTW, so your data stays organized, searchable, and ready for analysis without extra paperwork.

[Download Release](https://github.com/ThZobel/MetaFold/releases) · [Installation Guide](INSTALL.md) · [Documentation](https://metafold-docs.readthedocs.io/en/latest/) · [Example Templates](https://github.com/ThZobel/MetaFold/tree/main/templates) · [Mobile WebApp](https://github.com/ThZobel/MetaFold_WebApp)

> [!TIP]
> **🎬 Quick Demo Video** *(coming soon — drag & drop a short `.mp4` / `.mov` directly into the GitHub editor here)*

---

## Contents

- [How It Works (5 Simple Steps)](#how-it-works-5-simple-steps)
- [Why MetaFold?](#why-metafold)
- [Connected Lab Tools & Mobile Companion](#connected-lab-tools--mobile-companion)
- [Features](#features)
- [Screenshots](#screenshots)
- [Quick Start](#quick-start)
- [Documentation & Community](#documentation--community)
- [Acknowledgements & License](#acknowledgements--license)

---

## How It Works (5 Simple Steps)

1. **Choose a Template** — Pick a project or experiment template tailored to your lab workflow (or start from your project history).
2. **Set Path & Project Name** — Choose where to save your folder and give your experiment a clear name.
3. **Update Experimental Details** — Templates come pre-filled with your defaults; simply add or adjust what changed in this experiment (sample, conditions, notes).
4. **Select Integrations** — Optionally choose where to send your metadata (e.g., OMERO, eLabFTW, RSpace, n8n).
5. **Create Smart Folder** — MetaFold generates your structured, linked, and AI-ready folder instantly.

![MetaFold workflow in 5 simple steps](assets/screenshots/how-it-works-5-steps.png)

---

## Why MetaFold?

Scientists should focus on their research — not on metadata standards, folder schemas, or data management architecture.

**MetaFold** is a lightweight, **local-first** desktop application that lets you document your work as it happens. Standards like ISA or REMBI are handled behind the scenes, while your existing workflows and folder structures stay intact.

MetaFold does not replace your ELN, LIMS, or image repository — it connects them. Supported integrations automatically link the records created in external systems, connecting your local project, ELN experiment, and imaging dataset.

| ✍️ Capture | 🔍 Find | 🔗 Connect |
| :--- | :--- | :--- |
| Document experiments on the fly with simple, reusable templates — no complex setup required. | Scan existing project folders and rediscover experiments via fast faceted metadata search. | Inherit metadata across folders, build data lineage, and automatically link records across supported lab systems. |

---

## Connected Lab Tools & Mobile Companion

```mermaid
flowchart TB
    A["🔬 Scientific Work"] --> B["⚡ MetaFold"]

    B --> C["📓 ELNs<br/>elabFTW · RSpace"]
    B --> D["🖼️ Imaging<br/>OMERO"]
    B --> E["⚙️ Automation<br/>n8n"]
    B --> F["📁 Local & Export<br/>JSON · RO-Crate"]

    style A fill:#1e293b,color:#f8fafc,stroke:#475569
    style B fill:#6d28d9,color:#ffffff,stroke:#8b5cf6
    style C fill:#1e293b,color:#f8fafc,stroke:#475569
    style D fill:#1e293b,color:#f8fafc,stroke:#475569
    style E fill:#1e293b,color:#f8fafc,stroke:#475569
    style F fill:#1e293b,color:#f8fafc,stroke:#475569
```

- **OMERO** — Create datasets/projects, push structured metadata as namespaces, and link imaging data directly to your local folder.
- **eLabFTW & RSpace** — Create or link electronic lab notebook entries alongside your project folder with matching metadata.
- **n8n & AI-Ready JSON / RO-Crate** — Trigger lab automations via webhooks and store machine-readable metadata (`JSON` / `RO-Crate`) that Python scripts, Fiji macros, and AI tools can read out of the box.
- **📱 Mobile Companion — [MetaFold WebApp](https://github.com/ThZobel/MetaFold_WebApp)** — Need to capture metadata or scan sample codes directly at the bench or microscope? Use the companion mobile web app on your phone or tablet.

*Existing systems stay in charge of their specialized tasks. Metadata is populated when records are created; subsequent changes are not continuously synchronized between systems.*

---

## Features

- 📋 **Templates** — Lightweight, customizable JSON metadata forms with a reusable field library and personal defaults.
- ⚡ **Fast Project Creation** — Generate standardized folder structures and metadata files in seconds.
- ♻️ **Reuse & Project History** — Reopen recent projects from the sidebar history to reuse their metadata for new experiments, map matching fields into another template, or save any existing project as a new template in one click.
- 📷 **QR / Barcode Scanner & Labels** — Scan QR codes, DataMatrix, and 1D lab barcodes (Code128, Code39, EAN) via webcam to open projects, link samples, or fill metadata fields — plus direct ZPL label printer support.
- 📱 **Mobile Companion ([MetaFold WebApp](https://github.com/ThZobel/MetaFold_WebApp))** — Capture experiment metadata and scan QR/barcodes directly at the lab bench on mobile devices.
- 👥 **Group Management** — Multi-user & group-based access with RDM/ISA provenance.
- 🔍 **Find (Faceted Search)** — Recursively scan project folders and filter experiments dynamically by any metadata field.
- 🧬 **Visualize (Mermaid Lineage & Knowledge Graph)** — Explore project dependencies, `derived from` relationships, and interactive knowledge graphs.
- 🔗 **Connect & Link (elabFTW, OMERO, RSpace)** — Populate local metadata and connected records with the same metadata when creating them, automatically link records across supported systems, and open linked records directly from search results. Later changes are not automatically synchronized.
- ⚙️ **Workflow Automation (n8n)** — Trigger connected workflows via webhooks.
- 🖼️ **File Sidecars (BioFormats/bftools)** — Extract imaging metadata into OME-XML sidecar files.
- 📦 **Export** — Export structured metadata as JSON, export lineage dashboards, and package metadata as RO-Crate for reuse and downstream processing.

---

## Screenshots

<details open>
<summary><strong>Create a project from a template</strong></summary>

Choose a reusable template, capture your experiment metadata, and generate the project structure.

![Create a project from a template](assets/screenshots/1_metafold-main-interface.png)

</details>

<details open>
<summary><strong>Edit metadata templates</strong></summary>

Build and adapt lightweight metadata forms for your workflows.

![Metadata template editor](assets/screenshots/template-editor.png)
</details>

<details open>
<summary><strong>Find experiments with faceted search</strong></summary>

Scan existing project folders, filter by metadata, and open linked records.

![Faceted metadata search](assets/screenshots/faceted-search.png)

</details>

<details open>
<summary><strong>Explore project lineage</strong></summary>

View project dependencies and follow relationships between source and derived data.

![Project lineage visualization](assets/screenshots/project-lineage.png)

</details>

<details open>
<summary><strong>Local readme.html</strong></summary>

Open the locally saved `readme.html` to inspect metadata and directly open your project in your integrations like eLabFTW & OMERO.

![Local readme.html preview](assets/screenshots/readme.png)

</details>

---

## Quick Start

1. Download the latest installer for **Windows**, **macOS** (`arm64` Apple Silicon / `x64` Intel, macOS 13+), or **Linux** from the [Releases page](https://github.com/ThZobel/MetaFold/releases).
2. Check the **[Installation & Setup Guide](INSTALL.md)** for platform instructions (including the [macOS Gatekeeper first-launch note](INSTALL.md#macos-first-launch-gatekeeper)), building from source, and importing [example templates](https://github.com/ThZobel/MetaFold/tree/main/templates).
3. Want mobile bench-side capture? Check out the **[MetaFold WebApp](https://github.com/ThZobel/MetaFold_WebApp)**.

---

## Documentation & Community

<!--
- 📚 **[Full Documentation](https://metafold-docs.readthedocs.io/en/latest/)**
— Setup guides, template tutorials, and integration references
-->
- 🐛 **[Issues](https://github.com/ThZobel/MetaFold/issues)** & 💬 **[Discussions](https://github.com/ThZobel/MetaFold/discussions)** — Feedback, bug reports, and community exchange
- 📱 **[MetaFold WebApp](https://github.com/ThZobel/MetaFold_WebApp)** — Companion mobile app for bench-side metadata capture & QR scanning

---

## Acknowledgements & License

> [!NOTE]
> **Built with AI — driven by scientific workflows.**  
> MetaFold is 100% AI “vibe-coded”: its code is generated through iterative prompting and AI-assisted development, guided by human-defined requirements and practical research needs.

- **Inspiration:** Inspired by the [RDM-Desktop Tool](https://github.com/tomio13/RDM-Desktop) by T. Haraszti ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
- **Development:** Built with the assistance of AI using different models.
- **License:** See [LICENSE](LICENSE).

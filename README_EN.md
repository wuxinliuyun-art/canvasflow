# CanvasFlow

**A visual AI workflow canvas for product design, with built-in examples you can adapt**

Connect prompts, reference images, and generated results on one local canvas. Start with a complete example, replace its assets, and adapt the workflow for sketch coloring, material changes, design iterations, or portfolio pages without writing code.

[Download for Windows](https://github.com/wuxinliuyun-art/canvasflow/releases/latest) · [简体中文](README.md)

## Start with a Built-in Example

Open **Examples** in the upper-right corner and select a card to insert its prompts, reference images, nodes, and connections into your canvas. Inspect the existing inputs and results, then replace the images and edit the prompts to create your own version.

| What you want to do | Examples to explore |
| --- | --- |
| Develop a sketch into a rendering | Sketch to Line Art; Line-art Coloring |
| Explore designs from references | Reference-based Redesign; Reference to Rendering and Detail Editing |
| Refine materials and details | Material Change; Iterative Editing |
| Create presentation assets | Portfolio Drawing; Portfolio Introduction Page; Infographics |
| Generate subjects and improve images | Text to Image with Background Removal; High-resolution Repair |

Examples are added over time; availability depends on the downloaded version. AI generation requires your own API key and incurs charges from the API provider.

### Example Screenshots

These screenshots show built-in examples and practical workflows. Some earlier examples use interface layouts or model names that differ from the latest version.

**Sketch to Line Art**

![Sketch to line art workflow](assets/examples/ex_canvas-group98.en.png)

**Line-art Coloring**

![Style reference, helmet line art, and colored result](assets/examples/ex_canvas-group52.en.png)

**Material Change**

![Original product, material reference, and modified result](assets/examples/ex_canvas-group31.en.png)

**Reference to Rendering and Detail Editing**

![Reference-based rendering and detail editing workflow](assets/examples/ex_canvas-group74.en.png)

**Infographics**

![Process description and generated infographic](assets/examples/ex_canvas-group63.en.png)

**Portfolio Introduction Page**

![Portfolio introduction prompt and generated page](assets/examples/ex_canvas-group62.en.png)

**Image to Line Art**

![Image to line art workflow](docs/images/line-art.png)

**CMF Exploration**

![Product and material references for CMF exploration](docs/images/cmf-exploration.png)

**Product and Scene Composition**

![Product, background, and generated scene](docs/images/scene-composition.png)

**Angle Changes**

![Reference image and generated angle variations](docs/images/angle-variation.png)

**Poster Generation**

![Prompts, reference image, and generated product poster](docs/images/poster-workflow.png)

## What's New in the 2.6 Series

- Native `.NET 10 WPF + WebView2` desktop app with no Node process, local server, or listening port
- Interface hot updates with release-digest verification, per-file manifest verification, and startup rollback
- AI generation jobs share one right-side task queue with progress
- Independent always-on-top screenshot tool for fixed-region AI workflows
- Faster startup, image preview, and refined minimap and node interactions
- Program files live under `app\`; user data remains in `data\`, `download\`, and `export\`

---

## How to Use

### 1. Download and Run

1. Open [GitHub Releases](https://github.com/wuxinliuyun-art/canvasflow/releases/latest).
2. Download and run `CanvasFlow-Setup.exe`.
3. Complete the per-user installation, then launch CanvasFlow from the desktop or Start menu.
4. Launch CanvasFlow to enter the main canvas directly.

> The installer is not commercially code-signed yet. Windows or antivirus software may request confirmation on first launch. Confirm that the file came from this project's official Release before allowing it.

### 2. Enter Your API Key

1. Click the gear button in the upper-right corner.
2. Open the **AI Image** settings.
3. Enter your API Key and save.

[Register for API access](https://apimart.ai/register?aff=W5d401)

> Your API Key is stored on this computer and is not included in automatic project backups.

The desktop app encrypts the API Key through Windows secure storage. If secure storage is unavailable, CanvasFlow warns you and keeps the key only for the current session.

### 3. Create Nodes

Right-click an empty area of the canvas to create Text, Variable Combination, Image, AI Image, Angle Change, Group, and Screenshot Input nodes, or insert saved custom text and images.

You can also drag images from your computer onto the canvas or paste copied images.

### 4. Connect and Generate

```text
Text Node → Image Node (reference) → AI Image Node → Generated Result
```

1. Describe the desired image in a Text node.
2. Upload a reference image to an Image node.
3. Connect the nodes in series: Text Node → Image Node → AI Image Node, so the prompt and reference travel along the same branch.
4. Choose the model, resolution, quality, and aspect ratio in that node.
5. Click **Generate**.

For text-to-image generation, connect Text Node → AI Image Node directly. With a reference image, use the series connection above to create one task containing both text and image. Connecting the text and image separately to the AI Image node splits the incoming connections into multiple tasks. Results can appear in the AI node preview or as separate Image nodes, according to your settings.

### 5. Learn from Built-in Examples

The **Examples** button in the upper-right corner ships several complete workflows collected from real usage: iterative editing, material changes, text-to-image with background removal, line-art coloring, hi-res repair, and more. Click a card to insert the whole node group — prompts, reference images, and connections included — then swap in your own assets and run through it once.

---

## Core Features

### Visual Node Canvas

- Organize image workflows with nodes and connections
- Move, select, copy, paste, delete, undo, and redo
- Grid snapping, canvas zoom, minimap, and grouping
- Group nodes with Ctrl+G: name groups and collapse them into a slim bar
- Open the Examples panel (upper right) to insert a built-in example group in one click
- Click the keyboard icon in the lower-left corner to view shortcuts

### Built-in Examples

The Examples panel collects complete workflows from the author's day-to-day canvas. Each card is a named group of nodes; clicking a card inserts the whole group into the current canvas, so you can edit the text and images directly and take the connections apart once it runs.

- **Iterative Editing**: start from a one-line portrait prompt, then keep adding references and pointed edits (replace icons, change text, adjust elements) — the "generate → not happy → point at what to change" loop
- **Material Change**: combine a product image with a material reference and swap the target part via prompt
- **Text to Image with Background Removal**: generate a product shot from a text node, then auto-cut out the subject
- Further examples cover sketch-to-line-art conversion, line-art coloring, reference-based redesign and detail editing, portfolio drawing, portfolio introduction pages, infographics, and high-resolution repair

### AI Image Generation

- Text-to-image, text with references, and multiple reference images
- Independent model, resolution, quality, and aspect-ratio settings per AI Image node
- Multiple tasks can run separately with progress shown on each node
- Results become regular Image nodes that can be connected and processed further
- Network failures and HTTP `500 / 502 / 503 / 504` responses automatically try the next backup API endpoint; `401 / 403` stops immediately and asks you to check the API Key

### Task Queue

- AI generation jobs appear in the right-side task queue, with up to five jobs processed at once
- Each task shows a thumbnail, prompt summary, and status; queued jobs that have not been sent can be paused, resumed, or removed
- Running jobs continue to completion to avoid duplicate charges or lost results

### Screenshot Tool

- The Windows desktop app provides an independent always-on-top window for capturing a fixed screen region and sending it to AI generation
- Reuse custom text or take text and reference images from a Screenshot Input node on the canvas
- The screenshot is always the first reference image, and results are saved to `export\ai_generated\`
- Collapse the tool, preview results, double-click to enlarge, or right-click a generated result to copy the image

### Batch Generation

Multiple AI Image nodes can run at the same time. When using multiple references or grouped images, each result is displayed separately for easy selection and further processing.

### Custom Assets

- Save complete reusable text blocks and reference images
- Insert them quickly from the canvas context menu
- Share one local asset library across all projects
- Nodes created from assets are independent copies
- Editing or deleting an asset does not alter existing nodes
- Double-click custom images for a larger preview

The library includes seven reusable prompt presets: Model to Line Art, Detail to Full Scene, Image to Line Art, Multi-view Reference, CMF Transfer, High-resolution Restoration, and Photo to Line Art. View, edit, or add presets in **Settings → Library → Custom Text**, then insert them from the canvas context menu.

![Built-in text presets in the released library](docs/images/library-texts-v273.jpg)

The **Custom Components** tab also includes **Re-render** and **Marker Sketch Coloring**, reusable workflows that preserve node layout, reference images, and internal connections.

![Built-in Re-render and Marker Sketch Coloring components](docs/images/library-components-v273.jpg)

### Variable Library and Combination Nodes

- Define global variables and single-choice values in **Settings → Variable Library**.
- Each row selects one variable and one value; rows can be added, removed, and reordered by dragging.
- Output uses `value + variable name` in row order. For example, `Material: Plastic` and `Product: Dumbbell` produce `Plastic Material, Dumbbell Product`.
- Deleted variables or choices remain as invalid snapshots in existing nodes instead of silently changing prompts.

### Angle Change

- Connect one reference image and regenerate it from another viewpoint
- Horizontal, pitch, and roll adjustments from `-180°` to `180°`
- Zoom and optional reversal of left/right wording in the automatic prompt
- Prompts are relative to the source image's current viewpoint
- Results are created and connected as regular Image nodes

> This feature uses AI regeneration rather than true 3D rotation. Complex objects, hidden areas, and large angle changes may produce inconsistent results.

### Images and Interface

- Upload, drag, paste, replace, and clear images
- Double-click to preview and save images as custom assets
- Right-click an AI-generated Image node to copy the image itself and paste it into another application
- Simplified Chinese and English interfaces with remembered language choice
- Automatic project backup and GitHub Release update checks

---

## Saved Files and Common Questions

**For troubleshooting, we recommend using desktop Agents directly.** Share the error, reproduction steps, and relevant logs so the Agent can inspect the local application and configuration. Hide API keys and other sensitive information before sharing screenshots or logs.

### Where are generated images saved?

Generated images appear on the canvas and are also saved automatically to:

```text
CanvasFlow folder\export\ai_generated\
```

Right-click a generated image and choose **Open Generated Image Folder** to open its saved location. In the desktop app, image nodes stored in the local asset library also offer **Open Folder** in the context menu.

For example, if CanvasFlow is installed at `D:\CanvasFlow\`, the executable is at `D:\CanvasFlow\app\CanvasFlow.exe`, and generated images are saved in `D:\CanvasFlow\export\ai_generated\`.

Use the canvas **Export** action when you want to collect and organize generated results.

### Where are projects saved?

Automatic project backups are stored in:

```text
CanvasFlow folder\download\自动备份\
```

The current project name is used as the filename. Later saves overwrite the same named file, so only the latest backup for each project name is retained. You can also use the top Save button to save a project JSON manually.

### Where are custom assets saved?

Custom text and images are stored in CanvasFlow's local data folder. They remain on this computer, are not uploaded to GitHub, and are not preloaded in the installer.

`data/custom-library.json` is generated locally after the application runs; it is not bundled with the download.

### The installer will not run

- Check whether Windows or antivirus software blocked it.
- Confirm that the file came from the official Release.

### AI image generation failed or the network is unavailable

Check the API Key, network connection, token balance, and whether the selected model supports the chosen resolution and aspect ratio. CanvasFlow automatically tries backup endpoints after network failures or HTTP `500 / 502 / 503 / 504`; `401 / 403` means the API Key is invalid or lacks permission and must be verified again.

In the author's experience, APIMart's image service has been more stable than AGToken, so APIMart is the recommended starting point. Availability varies by model, channel, and network conditions.

If several models or sites cannot connect, try the network repair feature in an installed antivirus or security tool, then restart CanvasFlow and try again. If the issue persists, ask desktop Agents to investigate the specific error.

### How do updates work?

CanvasFlow checks GitHub Releases. When `CanvasFlow-Web.zip` is available, Settings can hot-update the interface after saving the project, verifying the GitHub SHA-256 digest and every manifest file, and atomically switching versions. Startup falls back if an installed interface is invalid. Updates that change the .NET host still use `CanvasFlow-Setup.exe`.

---

## Download and Feedback

### Download the Latest Version

[Download CanvasFlow for Windows](https://github.com/wuxinliuyun-art/canvasflow/releases/latest)

Choose `CanvasFlow-Setup.exe`. The Source code downloads shown automatically by GitHub are for developers and are not needed by regular users.

### Report a Problem

Open a [GitHub Issue](https://github.com/wuxinliuyun-art/canvasflow/issues) and, when possible, include a screenshot, reproduction steps, CanvasFlow version, browser console error, and the name of any antivirus software in use.

### Data and Privacy

- CanvasFlow runs locally; projects and custom assets remain on this computer.
- API Keys are encrypted with Windows secure storage and excluded from projects and automatic backups.
- AI generation sends prompts and reference images to the API service configured by the user.
- Do not upload private, confidential, or unauthorized images.

See the complete [CanvasFlow Privacy Policy](PRIVACY.md).

---

## Development Note

CanvasFlow is conceived, designed, and maintained by its author, with OpenAI Codex assisting in implementation, UI iteration, debugging, and documentation. This is an author-led open-source project developed with extensive AI assistance.

---

## License

CanvasFlow is open source under the [MIT License](LICENSE).

You may use, modify, and distribute this project, including for commercial purposes, as long as the original copyright and license notice are retained. The software is provided “as is,” without warranty.

Third-party AI APIs, models, and generated content remain subject to their respective service terms.

---

[Latest Release](https://github.com/wuxinliuyun-art/canvasflow/releases/latest) · [Report an Issue](https://github.com/wuxinliuyun-art/canvasflow/issues) · [简体中文](README.md)

Developer setup and build instructions are available in [SOURCE_SETUP.md](SOURCE_SETUP.md) (Chinese).

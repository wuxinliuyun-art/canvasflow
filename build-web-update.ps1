param(
    [string]$Version = "",
    [string]$MinimumHostVersion = "",
    [string]$OutputPath = ""
)

$ErrorActionPreference = "Stop"
$projectRoot = $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($Version)) {
    $package = Get-Content -LiteralPath (Join-Path $projectRoot "package.json") -Raw | ConvertFrom-Json
    $Version = [string]$package.version
}
if ([string]::IsNullOrWhiteSpace($MinimumHostVersion)) {
    # Default MinimumHostVersion to the latest PUBLISHED release, so UI-only
    # updates are not blocked on older hosts. Pass -MinimumHostVersion with the
    # CURRENT version only when the UI update really needs new host features.
    try {
        $latest = Invoke-RestMethod -Uri "https://api.github.com/repos/wuxinliuyun-art/canvasflow/releases/latest" -Headers @{ "User-Agent" = "CanvasFlow-Build" } -TimeoutSec 15
        $MinimumHostVersion = ([string]$latest.tag_name).TrimStart("v", "V")
        Write-Host "[Info] MinimumHostVersion defaulting to latest published release: $MinimumHostVersion"
    }
    catch {
        throw "Could not fetch the latest published release as MinimumHostVersion. Possible causes: network unavailable or GitHub rate limited. Suggested fix: retry later, or pass -MinimumHostVersion explicitly (usually the previous released version)."
    }
}
if ([string]::IsNullOrWhiteSpace($OutputPath)) {
    $OutputPath = Join-Path $projectRoot "release\CanvasFlow-Web.zip"
}

$files = @(
    "index.html",
    "modules/portfolio-launcher.js",
    "portfolio/app.js",
    "portfolio/default-state.json",
    "portfolio/index.html",
    "portfolio/model-catalog.js",
    "portfolio/prompt-templates.js",
    "portfolio/research-templates.js",
    "portfolio/runtime.js",
    "portfolio/styles.css",
    "portfolio/theme.css",

    "model-catalog.js",
    "assets/vendor/three/three.module.js",
    "assets/vendor/three/three.core.js",
    "assets/vendor/vtracer/vtracer-wasm.js",
    "assets/vendor/vtracer/vtracer_wasm_bg.wasm",
    "assets/vendor/vtracer/LICENSE",
    "assets/vendor/pptxgenjs/pptxgen.bundle.js",
    "assets/vendor/pptxgenjs/LICENSE",
    "assets/vendor/onnxruntime/ort.min.js",
    "assets/vendor/onnxruntime/ort-wasm-simd-threaded.jsep.mjs",
    "assets/vendor/onnxruntime/ort-wasm-simd-threaded.jsep.wasm",
    "assets/vendor/onnxruntime/LICENSE",
    "assets/models/u2netp.onnx",
    "assets/models/informative-drawings-lineart.onnx",
    "assets/browser-extension-help/canvasflow-open-folder.png",
    "assets/browser-extension-help/chrome-install.png",
    "assets/browser-extension-help/edge-install.png",
    "app.js",
    "styles.css",
    "canvas-runtime.js",
    "modules/local-sd.js",
    "modules/vector-trace-core.js",
    "modules/vector-trace-worker.js",
    "modules/vector-workbench.js",
    "modules/vector-workbench.css",
    "modules/manual-matting.js",
    "modules/ui/dialogs.js",
    "modules/ui/shared.js",
    "modules/ui/menus.js",
    "modules/ui/settings.js",
    "modules/core/state.js",
    "modules/core/history.js",
    "modules/core/storage.js",
    "modules/nodes/registry.js",
    "modules/nodes/palette.js",
    "modules/nodes/text.js",
    "modules/nodes/chat.js",
    "modules/nodes/browser.js",
    "modules/nodes/image.js",
    "modules/nodes/ai-image.js",
    "modules/nodes/ai-video.js",
    "modules/nodes/angle.js",
    "modules/nodes/screenshot.js",
    "modules/nodes/tools.js",
    "modules/nodes/inputs.js",
    "modules/ai/models.js",
    "modules/ai/references.js",
    "modules/ai/providers/agtoken.js",
    "modules/ai/providers/apimart.js",
    "modules/ai/service.js",
    "modules/ai/queue.js",
    "modules/ai/results.js",
    "modules/ai/generation.js",
    "modules/ai/video.js",
    "modules/ai/settings.js",
    "modules/editor/annotations.js",
    "modules/editor/session.js",
    "modules/editor/paint.js",
    "modules/editor/selection.js",
    "modules/editor/canvas-bridge.js",
    "modules/editor/history.js",
    "modules/editor/fill.js",
    "modules/editor/bindings.js",
    "modules/editor/palette.js",
    "modules/editor/palette-extraction.js",
    "modules/features/library.js",
    "modules/features/variables.js",
    "modules/features/templates.js",
    "modules/features/projects.js",
    "modules/features/examples.js",
    "modules/features/onboarding.js",
    "modules/features/mcp.js",
    "modules/features/assets.js",
    "modules/features/folder-import.js",
    "modules/features/project-files.js",
    "modules/canvas/drag.js",
    "modules/canvas/layout.js",
    "modules/canvas/groups.js",
    "modules/canvas/commands.js",
    "modules/canvas/clipboard.js",
    "modules/canvas/edges.js",
    "modules/canvas/render.js",
    "modules/canvas/minimap.js",
    "modules/canvas/annotations.js",
    "modules/canvas/node-events.js",
    "modules/canvas/group-run.js",
    "modules/canvas-edges.js",
    "modules/node-images.js",
    "modules/screenshot.js",
    "modules/ui-language.js",
    "modules/book-studio.js",
    "modules/region-hue.js",
    "modules/fill-selection.js",
    "modules/image-annotations.js",
    "modules/canvas-examples.js",
    "assets/examples/ex_canvas-group19.png",
    "assets/examples/ex_canvas-group20.png",
    "assets/examples/ex_canvas-group47.png",
    "assets/examples/ex_canvas-group52.png",
    "assets/examples/ex_canvas-group31.png",
    "assets/examples/ex_canvas-group20-2.png",
    "assets/examples/ex_canvas-group6.png",
    "assets/examples/ex_canvas-group63.png",
    "assets/examples/ex_canvas-group62.png",
    "assets/examples/ex_canvas-group74.png",
    "assets/examples/ex_canvas-group98.png",
    "assets/examples/ex_canvas-group237.png",
    "assets/examples/ex_canvas-group19.en.png",
    "assets/examples/ex_canvas-group20-2.en.png",
    "assets/examples/ex_canvas-group20.en.png",
    "assets/examples/ex_canvas-group31.en.png",
    "assets/examples/ex_canvas-group47.en.png",
    "assets/examples/ex_canvas-group52.en.png",
    "assets/examples/ex_canvas-group6.en.png",
    "assets/examples/ex_canvas-group62.en.png",
    "assets/examples/ex_canvas-group63.en.png",
    "assets/examples/ex_canvas-group74.en.png",
    "assets/examples/ex_canvas-group98.en.png",
    "builtin-templates/rerender-style.jpg",
    "builtin-templates/rerender-product.png",
    "builtin-templates/builtin-marker-style.png",
    "builtin-templates/builtin-marker-lineart.png",
    "cep-panel/CanvasFlowPanel/CSXS/manifest.xml",
    "cep-panel/CanvasFlowPanel/index.html",
    "cep-panel/CanvasFlowPanel/js/csinterface-lite.js",
    "cep-panel/CanvasFlowPanel/js/main.js",
    "cep-panel/CanvasFlowPanel/jsx/host.jsx",
    "cep-panel/CanvasFlowPanel/.debug",
    "uxp-panel/README.md",
    "uxp-panel/CanvasFlowPanel/manifest.json",
    "uxp-panel/CanvasFlowPanel/index.html",
    "uxp-panel/CanvasFlowPanel/styles.css",
    "uxp-panel/CanvasFlowPanel/main.js",
    "uxp-panel/CanvasFlowPanel/transport.js",
    "uxp-panel/CanvasFlowPanel/photoshop.js"
)
$exampleManifest = Get-Content -LiteralPath (Join-Path $projectRoot "modules/canvas-examples.js") -Raw -Encoding UTF8
$exampleAssets = [regex]::Matches($exampleManifest, "assets/examples/thumbnails/[a-f0-9]{64}\.(png|jpe?g|webp)") | ForEach-Object { $_.Value } | Sort-Object -Unique
$files += @($exampleAssets)

$stageRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("canvasflow-web-" + [Guid]::NewGuid().ToString("N"))
try {
    New-Item -ItemType Directory -Path $stageRoot -Force | Out-Null
    $hashes = [ordered]@{}
    foreach ($relative in $files) {
        $source = Join-Path $projectRoot $relative
        if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "Missing web update file: $relative" }
        $target = Join-Path $stageRoot $relative
        New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
        Copy-Item -LiteralPath $source -Destination $target -Force
        $hashes[$relative.Replace("\", "/")] = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
    }
    $manifest = [ordered]@{
        version = $Version.TrimStart("v", "V")
        minimumHostVersion = $MinimumHostVersion.TrimStart("v", "V")
        entry = "index.html"
        files = $hashes
    }
    $manifestJson = $manifest | ConvertTo-Json -Depth 5
    [System.IO.File]::WriteAllText((Join-Path $stageRoot "manifest.json"), $manifestJson, [System.Text.UTF8Encoding]::new($false))

    $resolvedOutput = [System.IO.Path]::GetFullPath($OutputPath)
    New-Item -ItemType Directory -Path (Split-Path -Parent $resolvedOutput) -Force | Out-Null
    if (Test-Path -LiteralPath $resolvedOutput) { Remove-Item -LiteralPath $resolvedOutput -Force }
    Compress-Archive -Path (Join-Path $stageRoot "*") -DestinationPath $resolvedOutput -CompressionLevel Optimal
    # Create an explicit empty directory entry; never copy local export contents.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [System.IO.Compression.ZipFile]::Open($resolvedOutput, [System.IO.Compression.ZipArchiveMode]::Update)
    try {
        [void]$archive.CreateEntry("export/")
    }
    finally { $archive.Dispose() }
    $archive = [System.IO.Compression.ZipFile]::OpenRead($resolvedOutput)
    try {
        $exportEntries = @($archive.Entries | Where-Object { $_.FullName.Replace("\", "/") -match "^export(?:/|$)" })
        if ($exportEntries.Count -ne 1 -or $exportEntries[0].FullName -ne "export/" -or $exportEntries[0].Length -ne 0) {
            throw "Web update package must contain an empty export/ directory."
        }
    }
    finally { $archive.Dispose() }
    $zipHash = (Get-FileHash -LiteralPath $resolvedOutput -Algorithm SHA256).Hash.ToLowerInvariant()
    Write-Host "[Done] Web update package: $resolvedOutput"
    Write-Host "[Verify] SHA-256: $zipHash"
    Write-Host "[Release] Upload with CanvasFlow-Setup.exe. Keep the asset name CanvasFlow-Web.zip."
}
finally {
    if (Test-Path -LiteralPath $stageRoot) { Remove-Item -LiteralPath $stageRoot -Recurse -Force }
}

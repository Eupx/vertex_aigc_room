import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";
import { Storage } from "@google-cloud/storage";
import { env } from "./env.js";

export const storageClient = env.VERTEX_GCS_BUCKET ? new Storage() : null;
const execFileAsync = promisify(execFile);

const PROJECTS_ROOT = path.join(env.MEDIA_ROOT, "projects");
const REGISTRY_PATH = path.join(PROJECTS_ROOT, "registry.json");

type ProjectRegistry = {
  sequence: number;
  entries: Record<string, string>;
};

type ProjectStoragePaths = {
  folderName: string;
  rootDir: string;
  uploadsDir: string;
  generatedDir: string;
  thumbnailsDir: string;
  logsDir: string;
};

function formatProjectFolderTimestamp(date: Date) {
  const yyyy = String(date.getFullYear());
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${yyyy}${mm}${dd}-${hh}${min}${ss}`;
}

async function readProjectRegistry(): Promise<ProjectRegistry> {
  try {
    const raw = await fs.readFile(REGISTRY_PATH, "utf-8");
    const parsed = JSON.parse(raw) as Partial<ProjectRegistry>;
    return {
      sequence: Number.isFinite(parsed.sequence) ? Number(parsed.sequence) : 0,
      entries:
        parsed.entries && typeof parsed.entries === "object" && !Array.isArray(parsed.entries)
          ? Object.fromEntries(
              Object.entries(parsed.entries).filter(
                (entry): entry is [string, string] => typeof entry[0] === "string" && typeof entry[1] === "string",
              ),
            )
          : {},
    };
  } catch {
    return {
      sequence: 0,
      entries: {},
    };
  }
}

async function writeProjectRegistry(registry: ProjectRegistry) {
  await fs.mkdir(PROJECTS_ROOT, { recursive: true });
  await fs.writeFile(REGISTRY_PATH, JSON.stringify(registry, null, 2), "utf-8");
}

function assertProjectPathInsideRoot(candidatePath: string) {
  const relative = path.relative(PROJECTS_ROOT, candidatePath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Refusing to operate outside project storage root: ${candidatePath}`);
  }
}

async function movePathToRecycleBin(targetPath: string) {
  assertProjectPathInsideRoot(targetPath);

  if (process.platform !== "win32") {
    await fs.rm(targetPath, { recursive: true, force: true });
    return;
  }

  const escapedTarget = targetPath.replace(/'/g, "''");
  const script = [
    "Add-Type -AssemblyName Microsoft.VisualBasic",
    `$target = '${escapedTarget}'`,
    "if (-not (Test-Path -LiteralPath $target)) { exit 0 }",
    "$item = Get-Item -LiteralPath $target",
    "if ($item.PSIsContainer) {",
    "  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($target, [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)",
    "} else {",
    "  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($target, [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)",
    "}",
  ].join("; ");

  await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    windowsHide: true,
  });
}

export async function removeProjectMediaDirs(projectId: string) {
  const trimmedProjectId = projectId.trim();
  if (!trimmedProjectId) {
    return null;
  }

  const registry = await readProjectRegistry();
  const folderName = registry.entries[trimmedProjectId];
  if (!folderName) {
    return null;
  }

  const rootDir = path.join(PROJECTS_ROOT, folderName);
  assertProjectPathInsideRoot(rootDir);

  await movePathToRecycleBin(rootDir);
  delete registry.entries[trimmedProjectId];
  await writeProjectRegistry(registry);

  return {
    folderName,
    rootDir,
  };
}

export async function ensureProjectMediaDirs(projectId: string): Promise<ProjectStoragePaths> {
  const trimmedProjectId = projectId.trim();
  if (!trimmedProjectId) {
    throw new Error("Missing projectId for project storage");
  }

  const registry = await readProjectRegistry();
  let folderName = registry.entries[trimmedProjectId];

  if (!folderName) {
    const nextSequence = registry.sequence + 1;
    folderName = `${formatProjectFolderTimestamp(new Date())}_project(${nextSequence})`;
    registry.sequence = nextSequence;
    registry.entries[trimmedProjectId] = folderName;
    await writeProjectRegistry(registry);
  }

  const rootDir = path.join(PROJECTS_ROOT, folderName);
  const uploadsDir = path.join(rootDir, "uploads");
  const generatedDir = path.join(rootDir, "generated");
  const thumbnailsDir = path.join(rootDir, "thumbnails");
  const logsDir = path.join(rootDir, "logs");

  await Promise.all(
    [rootDir, uploadsDir, generatedDir, thumbnailsDir, logsDir].map((dir) =>
      fs.mkdir(dir, { recursive: true }),
    ),
  );

  return {
    folderName,
    rootDir,
    uploadsDir,
    generatedDir,
    thumbnailsDir,
    logsDir,
  };
}

export async function ensureMediaDirs() {
  await Promise.all(
    ["uploads", "generated", "thumbnails", "backups", "gcs-cache", "logs", "projects"].map((dir) =>
      fs.mkdir(path.join(env.MEDIA_ROOT, dir), { recursive: true }),
    ),
  );
}

export async function createThumbnail(
  inputPath: string,
  outputName: string,
  options?: { projectId?: string | null },
) {
  const outputPath = options?.projectId
    ? path.join((await ensureProjectMediaDirs(options.projectId)).thumbnailsDir, outputName)
    : path.join(env.MEDIA_ROOT, "thumbnails", outputName);
  await sharp(inputPath).resize(480, 480, { fit: "inside" }).toFile(outputPath);
  return outputPath;
}

export async function maybeUploadToGcs(localPath: string, objectName: string) {
  if (!storageClient || !env.VERTEX_GCS_BUCKET) {
    return null;
  }

  const bucket = storageClient.bucket(env.VERTEX_GCS_BUCKET);
  await bucket.upload(localPath, {
    destination: objectName,
    predefinedAcl: "private",
  });
  return `gs://${env.VERTEX_GCS_BUCKET}/${objectName}`;
}

export async function splitGridImage(
  inputPath: string,
  layout: "2x2" | "3x3" | "4x4",
  outputDir: string,
): Promise<string[]> {
  const cols = layout === "4x4" ? 4 : layout === "3x3" ? 3 : 2;
  const image = sharp(inputPath);
  const { width = 1024, height = 1024 } = await image.metadata();
  const cellW = Math.floor(width / cols);
  const cellH = Math.floor(height / cols);
  const outputPaths: string[] = [];

  for (let row = 0; row < cols; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const rand = Math.random().toString(36).slice(2, 7);
      const outPath = path.join(
        outputDir,
        `cell_r${row}_c${col}_${Date.now()}_${rand}.png`,
      );
      await sharp(inputPath)
        .extract({
          left: col * cellW,
          top: row * cellH,
          width: cellW,
          height: cellH,
        })
        .png({ compressionLevel: 6 })
        .toFile(outPath);
      outputPaths.push(outPath);
    }
  }

  return outputPaths;
}

export async function upscaleImageSharp(
  inputPath: string,
  outputDir: string,
  factor: 2 | 4,
): Promise<string> {
  const { width = 512, height = 512 } = await sharp(inputPath).metadata();
  const rand = Math.random().toString(36).slice(2, 7);
  const outPath = path.join(
    outputDir,
    `upscaled_${factor}x_${Date.now()}_${rand}.png`,
  );
  await sharp(inputPath)
    .resize(width * factor, height * factor, { kernel: "lanczos3" })
    .png({ compressionLevel: 6 })
    .toFile(outPath);
  return outPath;
}

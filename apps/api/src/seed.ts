import { prisma } from "./prisma.js";

async function main() {
  const existing = await prisma.project.findFirst({
    where: {
      name: "AIGC Room Demo",
    },
  });

  if (existing) {
    return;
  }

  const project = await prisma.project.create({
    data: {
      name: "AIGC Room Demo",
      description: "Local-first canvas for node-based image and video generation workflows.",
      canvases: {
        create: {
          name: "Main Canvas",
          templateKey: "libtv-node-starter",
          nodes: {
            create: [
              {
                type: "text",
                positionX: 120,
                positionY: 180,
                title: "Scene Prompt",
                prompt: "A cinematic still of a silver astronaut walking through a neon banana market at dusk.",
                modelId: "gemini-3-flash-preview",
                metadata: {
                  role: "manual",
                },
              },
              {
                type: "image",
                positionX: 520,
                positionY: 160,
                title: "Keyframe Image",
                prompt: "Use the connected text to generate a dramatic establishing frame.",
                modelId: "imagen4-fast",
                metadata: {
                  role: "generator",
                  aspectRatio: "16:9",
                  outputResolution: "1K",
                  sampleCount: 1,
                },
              },
              {
                type: "video",
                positionX: 940,
                positionY: 160,
                title: "Motion Clip",
                prompt: "The camera slowly pushes in while signs glow and fabric moves in the wind.",
                modelId: "veo31-lite",
                metadata: {
                  role: "generator",
                  aspectRatio: "16:9",
                  videoResolution: "720p",
                  durationSeconds: 4,
                  includeAudio: false,
                },
              },
            ],
          },
        },
      },
    },
    include: {
      canvases: {
        include: {
          nodes: true,
        },
      },
    },
  });

  const canvas = project.canvases[0];
  const [textNode, imageNode, videoNode] = canvas.nodes;

  await prisma.edge.createMany({
    data: [
      {
        canvasId: canvas.id,
        sourceId: textNode.id,
        targetId: imageNode.id,
        label: "prompt",
      },
      {
        canvasId: canvas.id,
        sourceId: imageNode.id,
        targetId: videoNode.id,
        label: "image-input",
      },
    ],
  });
}

main()
  .catch(async (error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

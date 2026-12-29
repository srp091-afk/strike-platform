import assert from "node:assert/strict";
import { test } from "node:test";

import sharp from "sharp";

import { renderCreativeToPngBuffer } from "@/lib/creatives/server-render-core";
import { CREATIVE_STYLE_IDS } from "@/lib/studio-styles";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function createSyntheticWebpDataUri(color: { r: number; g: number; b: number }): Promise<string> {
  const buf = await sharp({
    create: {
      width: 400,
      height: 500,
      channels: 4,
      background: { ...color, alpha: 1 },
    },
  })
    .webp({ quality: 80 })
    .toBuffer();
  return `data:image/webp;base64,${buf.toString("base64")}`;
}

test("renderCreativeToPngBuffer renders Style1_VS (4:5, 2 webp images) with Cyrillic & Slovak text", async () => {
  const [beforeUri, afterUri] = await Promise.all([
    createSyntheticWebpDataUri({ r: 60, g: 60, b: 70 }),
    createSyntheticWebpDataUri({ r: 30, g: 140, b: 190 }),
  ]);

  const png = await renderCreativeToPngBuffer({
    styleId: CREATIVE_STYLE_IDS.beforeAfterVs,
    format: "4:5",
    accentColor: "#FFE600",
    texts: {
      headline: "Renovácia kúpeľní · Ремонт ванных",
      subheadline: "Záruka 5 rokov · čšžľť áéíóúýôä",
      bullets: ["Čistá práca", "Pevná cena", "Záruka zmluvou", "Срок 14 дней"],
      antiBullets: ["Skryté poplatky", "Meškanie termínov", "Штрафы и срывы", "Хаос в смете"],
      badge: "Zľava 20% do piatku",
      cta: "Zistiť cenu",
    },
    imageUrls: [beforeUri, afterUri],
  });

  assert.equal(png.subarray(0, 8).equals(PNG_MAGIC), true, "Output must start with PNG magic bytes");
  const meta = await sharp(png).metadata();
  assert.equal(meta.format, "png");
  assert.equal(meta.width, 1080);
  assert.equal(meta.height, 1350);
});

test("renderCreativeToPngBuffer renders Style3_PremiumDark (9:16, 1 webp image) with Cyrillic & Slovak text", async () => {
  const bgUri = await createSyntheticWebpDataUri({ r: 24, g: 36, b: 58 });

  const png = await renderCreativeToPngBuffer({
    styleId: CREATIVE_STYLE_IDS.premiumDark,
    format: "9:16",
    accentColor: "#CF0234",
    texts: {
      headline: "Премиальный сервис · čšžľť",
      subheadline: "Запуск под ключ за 7 дней — áéíóúýôä",
      bullets: ["Быстрый старт", "Гарантия результата", "Прозрачная смета", "Podpora v SK"],
      badge: "Только 3 проекта в мае",
      cta: "Оставить заявку",
    },
    imageUrl: bgUri,
  });

  assert.equal(png.subarray(0, 8).equals(PNG_MAGIC), true, "Output must start with PNG magic bytes");
  const meta = await sharp(png).metadata();
  assert.equal(meta.format, "png");
  assert.equal(meta.width, 1080);
  assert.equal(meta.height, 1920);
});

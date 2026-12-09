import sharp from "sharp";
import PDFDocument from "pdfkit";
import { processWithDocFix, docFixEnabled } from "./docfix.service";

export class DocumentProcessorService {
  static async processSelfie(imageBuffer: Buffer, mimeType: string) {
    if (mimeType === "image/heic" || mimeType === "image/heif") {
      throw new Error("HEIC processing is not yet supported in Version 1.");
    }

    if (docFixEnabled()) return processWithDocFix("selfie", imageBuffer, mimeType);

    const metadata = await sharp(imageBuffer).metadata();
    const width = metadata.width || 280;
    const height = metadata.height || 380;
    
    // Calculate the square size using the minimum dimension of the original image
    const size = Math.min(width, height);

    // Perform a true center square crop and output as a standard JPEG.
    // The circular SVG mask and composite step have been entirely removed.
    const buffer = await sharp(imageBuffer)
      .resize(size, size, { fit: "cover", position: "center" })
      .jpeg({ quality: 90 })
      .toBuffer();

    return { buffer, mimeType: "image/jpeg", size: buffer.length };
  }

  static async generateStandardizedPdf(
    fileBuffer: Buffer,
    mimeType: string,
  ): Promise<any> {
    if (docFixEnabled()) return processWithDocFix("document", fileBuffer, mimeType);
    if (mimeType.startsWith("image/")) {
      return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ margin: 0, size: "A4" });
        const buffers: Buffer[] = [];

        doc.on("data", buffers.push.bind(buffers));
        doc.on("end", () => {
          const pdfBuffer = Buffer.concat(buffers);
          resolve({
            buffer: pdfBuffer,
            mimeType: "application/pdf",
            size: pdfBuffer.length,
            extension: "pdf",
          });
        });
        doc.on("error", reject);

        doc.image(fileBuffer, 0, 0, {
          fit: [595.28, 841.89],
          align: "center",
          valign: "center",
        });
        doc.end();
      });
    } else if (mimeType === "application/pdf") {
      return {
        buffer: fileBuffer,
        mimeType: "application/pdf",
        size: fileBuffer.length,
        extension: "pdf",
      };
    } else {
      throw new Error(
        "Unsupported document format. Only images and PDFs are allowed.",
      );
    }
  }
}
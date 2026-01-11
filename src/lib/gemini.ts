import { GoogleGenerativeAI } from "@google/generative-ai";

// Note: In a production app, this should be handled by a backend to keep the API key safe.
const API_KEY = import.meta.env.VITE_GEMINI_API_KEY;

const genAI = new GoogleGenerativeAI(API_KEY || "");

export async function extractBookInfo(imageBlob: Blob) {
    if (!API_KEY) {
        throw new Error("Missing Gemini API Key. Please add VITE_GEMINI_API_KEY to your .env.local file.");
    }

    const model = genAI.getGenerativeModel({
        model: "models/gemini-2.5-flash-lite",
        generationConfig: {
            responseMimeType: "application/json",
        }
    });

    const imageData = await blobToGenerativePart(imageBlob);

    const prompt = `
    Analyze this book cover image and extract the book title and the author's name.

    Return a JSON object with exactly these fields:
    - title: (string) the book title found
    - author: (string) the author name found
  `;

    try {
        const result = await model.generateContent([prompt, imageData]);
        const response = await result.response;
        return JSON.parse(response.text());
    } catch (err) {
        console.error("Gemini OCR Error:", err);
        throw new Error("Failed to extract book info. Please try again or add manually.");
    }
}

const KIE_API_KEY = import.meta.env.VITE_KIE_API_KEY;

export async function transformBookCover(imageUrl: string) {
    if (!KIE_API_KEY) {
        throw new Error("Missing Kie.ai API Key. Please add VITE_KIE_API_KEY to your .env.local file.");
    }

    // Create task on Kie.ai using nano-banana-edit model
    const response = await fetch("https://api.kie.ai/api/v1/jobs/createTask", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${KIE_API_KEY}`
        },
        body: JSON.stringify({
            model: "google/nano-banana-edit",
            input: {
                prompt: "Transform this image into a clean, flat, professional book cover. Completely isolate the front cover only. Remove the background entirely and output with a transparent background (alpha channel)—no white, no solid color, no backdrop. Remove hands, stickers, barcodes, shadows, reflections, and any objects not part of the cover design. Flatten the perspective to a perfect 2D rectangle. Crop tightly so the cover art and text extend exactly to the image edges with no margins, padding, or extra space. The final image should contain only the book’s front cover, edge-to-edge, nothing else.",
                image_urls: [imageUrl],
                output_format: "jpeg"
            }
        })
    });

    const resData = await response.json();
    if (resData.code !== 200) {
        throw new Error(`Kie.ai error: ${resData.message || 'Unknown error'}`);
    }

    const taskId = resData.data.taskId;

    // Poll for completion (max 2 minutes)
    for (let i = 0; i < 60; i++) {
        await new Promise(r => setTimeout(r, 2000));

        const pollResponse = await fetch(`https://api.kie.ai/api/v1/jobs/recordInfo?taskId=${taskId}`, {
            headers: { "Authorization": `Bearer ${KIE_API_KEY}` }
        });

        const pollData = await pollResponse.json();
        if (pollData.code === 200) {
            const state = pollData.data.state;
            if (state === "success") {
                const result = JSON.parse(pollData.data.resultJson);
                return result.resultUrls[0] as string;
            } else if (state === "fail") {
                throw new Error(`Kie.ai task failed: ${pollData.data.failMsg || 'Generation error'}`);
            }
        }
        // Continue polling if pending/running
    }

    throw new Error("Kie.ai transformation timed out.");
}

async function blobToGenerativePart(blob: Blob) {
    const base64EncodedDataPromise = new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve((reader.result as string).split(',')[1]);
        reader.readAsDataURL(blob);
    });
    return {
        inlineData: { data: await base64EncodedDataPromise, mimeType: blob.type },
    };
}

import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { extname } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { generateSpeech } from "../tts.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each([
  ["alloy", "alloy"],
  [undefined, "cedar"],
])(
  "sends the selected Realtime voice (%s) and returns decodable MP3 audio",
  async (voice, expectedVoice) => {
    const text = "Bonjour.";
    const pcm = Buffer.alloc(24000 * 2);
    const send = vi.fn();
    const close = vi.fn();
    class RealtimeSocket {
      onmessage?: (event: { data: string }) => void;
      close = close;
      constructor(
        readonly url: URL,
        readonly options: { headers: Record<string, string> }
      ) {
        expect(url.toString()).toBe("wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini");
        expect(options.headers.Authorization).toBe("Bearer test-key");
        queueMicrotask(() => this.emit({ type: "session.created" }));
      }
      emit(event: unknown) {
        this.onmessage?.({ data: JSON.stringify(event) });
      }
      send(data: string) {
        send(JSON.parse(data));
        for (const chunk of [pcm.subarray(0, 24000), pcm.subarray(24000)]) {
          this.emit({ type: "response.output_audio.delta", delta: chunk.toString("base64") });
        }
        this.emit({ type: "response.done", response: { status: "completed" } });
      }
    }
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubGlobal("WebSocket", RealtimeSocket);

    const result = await generateSpeech({ provider: "openai", text, voice });
    try {
      expect(send).toHaveBeenCalledWith({
        type: "response.create",
        response: expect.objectContaining({
          audio: { output: { voice: expectedVoice, format: { type: "audio/pcm", rate: 24000 } } },
          input: [{ type: "message", role: "user", content: [{ type: "input_text", text }] }],
        }),
      });
      expect(close).toHaveBeenCalledOnce();
      expect(result).toMatchObject({ provider: "openai", voice: expectedVoice });
      expect(extname(result.filePath)).toBe(".mp3");
      const codec = execFileSync(
        "ffprobe",
        ["-v", "error", "-show_entries", "stream=codec_name", "-of", "csv=p=0", result.filePath],
        { encoding: "utf8" }
      );
      expect(codec.trim()).toBe("mp3");
      const decoded = execFileSync("ffmpeg", [
        "-v",
        "error",
        "-i",
        result.filePath,
        "-f",
        "s16le",
        "pipe:1",
      ]);
      // MP3 encoders may add padding at frame boundaries.
      expect(decoded.length / 48000).toBeCloseTo(1, 1);
    } finally {
      rmSync(result.filePath, { force: true });
    }
  }
);

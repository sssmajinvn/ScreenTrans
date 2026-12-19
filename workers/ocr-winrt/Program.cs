using System.Buffers.Binary;
using System.Diagnostics;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;

namespace GameLens.OcrWorker;

internal sealed record RequestHeader
{
    [JsonPropertyName("id")]
    public int Id { get; init; }

    [JsonPropertyName("cmd")]
    public string Cmd { get; init; } = string.Empty;

    [JsonPropertyName("languageTag")]
    public string? LanguageTag { get; init; }

    [JsonPropertyName("width")]
    public int Width { get; init; }

    [JsonPropertyName("height")]
    public int Height { get; init; }

    [JsonPropertyName("dataLength")]
    public int DataLength { get; init; }
}

internal sealed record OcrRectDto(
    [property: JsonPropertyName("x")] int X,
    [property: JsonPropertyName("y")] int Y,
    [property: JsonPropertyName("width")] int Width,
    [property: JsonPropertyName("height")] int Height
);

internal sealed record OcrBlockDto(
    [property: JsonPropertyName("text")] string Text,
    [property: JsonPropertyName("bbox")] OcrRectDto Bbox,
    [property: JsonPropertyName("confidence")] double? Confidence
);

internal sealed record WorkerResponseDto
{
    [JsonPropertyName("id")]
    public int Id { get; init; }

    [JsonPropertyName("ok")]
    public bool Ok { get; init; }

    [JsonPropertyName("languageTag")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? LanguageTag { get; init; }

    [JsonPropertyName("durationMs")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? DurationMs { get; init; }

    [JsonPropertyName("fullText")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? FullText { get; init; }

    [JsonPropertyName("blocks")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public List<OcrBlockDto>? Blocks { get; init; }

    [JsonPropertyName("languages")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public List<string>? Languages { get; init; }

    [JsonPropertyName("error")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Error { get; init; }
}

internal static class Program
{
    private static readonly Dictionary<string, OcrEngine> EngineCache = new(StringComparer.OrdinalIgnoreCase);

    private static async Task<int> Main()
    {
        using Stream stdin = Console.OpenStandardInput();
        using var stdoutWriter = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(encoderShouldEmitUTF8Identifier: false))
        {
            AutoFlush = true
        };

        byte[] lengthPrefix = new byte[4];

        while (true)
        {
            bool hasHeader = await ReadExactAsync(stdin, lengthPrefix, 0, 4);
            if (!hasHeader)
            {
                break; // Clean EOF when parent closes stdin
            }

            int headerLen = BinaryPrimitives.ReadInt32LittleEndian(lengthPrefix);
            if (headerLen <= 0 || headerLen > 65536)
            {
                await Console.Error.WriteLineAsync($"Invalid header length: {headerLen}");
                return 2;
            }

            byte[] headerBytes = new byte[headerLen];
            if (!await ReadExactAsync(stdin, headerBytes, 0, headerLen))
            {
                break;
            }

            RequestHeader? req;
            try
            {
                req = JsonSerializer.Deserialize<RequestHeader>(headerBytes);
            }
            catch (Exception ex)
            {
                await WriteResponseAsync(stdoutWriter, new WorkerResponseDto
                {
                    Id = 0,
                    Ok = false,
                    Error = $"Header parse error: {ex.Message}"
                });
                continue;
            }

            if (req is null)
            {
                continue;
            }

            byte[]? payloadBytes = null;
            if (req.DataLength > 0)
            {
                if (req.DataLength > 64 * 1024 * 1024)
                {
                    await WriteResponseAsync(stdoutWriter, new WorkerResponseDto
                    {
                        Id = req.Id,
                        Ok = false,
                        Error = $"Payload exceeds max limit: {req.DataLength}"
                    });
                    return 3;
                }

                payloadBytes = new byte[req.DataLength];
                if (!await ReadExactAsync(stdin, payloadBytes, 0, req.DataLength))
                {
                    break;
                }
            }

            WorkerResponseDto response = await HandleRequestAsync(req, payloadBytes);
            await WriteResponseAsync(stdoutWriter, response);
        }

        return 0;
    }

    private static async Task<WorkerResponseDto> HandleRequestAsync(RequestHeader req, byte[]? payload)
    {
        try
        {
            if (req.Cmd == "languages")
            {
                var langs = OcrEngine.AvailableRecognizerLanguages
                    .Select(l => l.LanguageTag)
                    .ToList();

                return new WorkerResponseDto
                {
                    Id = req.Id,
                    Ok = true,
                    Languages = langs
                };
            }

            if (req.Cmd == "recognize")
            {
                if (payload is null || req.Width <= 0 || req.Height <= 0)
                {
                    return new WorkerResponseDto
                    {
                        Id = req.Id,
                        Ok = false,
                        Error = "Invalid image frame dimensions or empty buffer"
                    };
                }

                int expectedBytes = req.Width * req.Height * 4;
                if (payload.Length < expectedBytes)
                {
                    return new WorkerResponseDto
                    {
                        Id = req.Id,
                        Ok = false,
                        Error = $"Buffer size mismatch: expected {expectedBytes}, got {payload.Length}"
                    };
                }

                var sw = Stopwatch.StartNew();
                (OcrEngine engine, string resolvedTag) = ResolveEngine(req.LanguageTag);

                using SoftwareBitmap bitmap = SoftwareBitmap.CreateCopyFromBuffer(
                    payload.AsBuffer(0, expectedBytes),
                    BitmapPixelFormat.Bgra8,
                    req.Width,
                    req.Height,
                    BitmapAlphaMode.Premultiplied
                );

                Windows.Media.Ocr.OcrResult ocrResult = await engine.RecognizeAsync(bitmap);
                sw.Stop();

                var blocks = new List<OcrBlockDto>(ocrResult.Lines.Count);
                foreach (OcrLine line in ocrResult.Lines)
                {
                    OcrRectDto bbox = ComputeLineBoundingRect(line);
                    blocks.Add(new OcrBlockDto(line.Text, bbox, null));
                }

                return new WorkerResponseDto
                {
                    Id = req.Id,
                    Ok = true,
                    LanguageTag = resolvedTag,
                    DurationMs = Math.Round(sw.Elapsed.TotalMilliseconds, 2),
                    FullText = ocrResult.Text,
                    Blocks = blocks
                };
            }

            return new WorkerResponseDto
            {
                Id = req.Id,
                Ok = false,
                Error = $"Unsupported command: {req.Cmd}"
            };
        }
        catch (Exception ex)
        {
            return new WorkerResponseDto
            {
                Id = req.Id,
                Ok = false,
                Error = ex.Message
            };
        }
    }

    private static (OcrEngine Engine, string ResolvedTag) ResolveEngine(string? requestedTag)
    {
        string tag = string.IsNullOrWhiteSpace(requestedTag) ? "en-US" : requestedTag.Trim();

        if (EngineCache.TryGetValue(tag, out OcrEngine? cached))
        {
            return (cached, cached.RecognizerLanguage.LanguageTag);
        }

        Language lang = new(tag);
        if (OcrEngine.IsLanguageSupported(lang))
        {
            OcrEngine? engine = OcrEngine.TryCreateFromLanguage(lang);
            if (engine is not null)
            {
                EngineCache[tag] = engine;
                return (engine, engine.RecognizerLanguage.LanguageTag);
            }
        }

        OcrEngine? fallback = OcrEngine.TryCreateFromUserProfileLanguages();
        if (fallback is not null)
        {
            return (fallback, fallback.RecognizerLanguage.LanguageTag);
        }

        throw new InvalidOperationException(
            $"No supported Windows OCR language pack found for '{tag}' or user profile."
        );
    }

    private static OcrRectDto ComputeLineBoundingRect(OcrLine line)
    {
        if (line.Words.Count == 0)
        {
            return new OcrRectDto(0, 0, 0, 0);
        }

        double minX = double.MaxValue;
        double minY = double.MaxValue;
        double maxX = double.MinValue;
        double maxY = double.MinValue;

        foreach (OcrWord word in line.Words)
        {
            var r = word.BoundingRect;
            if (r.X < minX) minX = r.X;
            if (r.Y < minY) minY = r.Y;
            if (r.X + r.Width > maxX) maxX = r.X + r.Width;
            if (r.Y + r.Height > maxY) maxY = r.Y + r.Height;
        }

        return new OcrRectDto(
            (int)Math.Floor(minX),
            (int)Math.Floor(minY),
            (int)Math.Ceiling(maxX - minX),
            (int)Math.Ceiling(maxY - minY)
        );
    }

    private static async Task<bool> ReadExactAsync(Stream stream, byte[] buffer, int offset, int count)
    {
        int totalRead = 0;
        while (totalRead < count)
        {
            int read = await stream.ReadAsync(buffer.AsMemory(offset + totalRead, count - totalRead));
            if (read == 0)
            {
                return false;
            }
            totalRead += read;
        }
        return true;
    }

    private static Task WriteResponseAsync(StreamWriter writer, WorkerResponseDto response)
    {
        string json = JsonSerializer.Serialize(response);
        return writer.WriteLineAsync(json);
    }
}

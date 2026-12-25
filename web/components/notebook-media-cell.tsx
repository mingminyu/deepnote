"use client";

import * as React from "react";
import { AudioLines, Film, Link2, RefreshCw, Trash2, Upload, Video } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  errMsg,
  formatMediaSize,
  isAllowedMediaUrl,
  MEDIA_ACCEPT,
  mediaPlaybackUrl,
  resolveMediaKind,
  uploadNotebookMedia,
  type MediaKind,
  type NotebookCell,
} from "@/lib/notebooks";

interface MediaCellProps {
  cell: NotebookCell;
  notebookId: number;
  locked: boolean;
  onChange: (patch: Partial<NotebookCell>) => void;
}

/** 从 URL 中提取可读名称，供外部链接展示。 */
function displayName(cell: NotebookCell): string {
  if (cell.mediaName) return cell.mediaName;
  const source = cell.source.trim();
  try {
    const path = new URL(source).pathname;
    const tail = decodeURIComponent(path.split("/").filter(Boolean).pop() ?? "");
    return tail || source;
  } catch {
    return source;
  }
}

export function NotebookMediaCell({
  cell,
  notebookId,
  locked,
  onChange,
}: MediaCellProps) {
  const [editing, setEditing] = React.useState(false);
  const [panel, setPanel] = React.useState<"upload" | "url">("upload");
  const [urlDraft, setUrlDraft] = React.useState("");
  const [uploading, setUploading] = React.useState(false);
  const [dragOver, setDragOver] = React.useState(false);
  const [error, setError] = React.useState("");
  const [playbackError, setPlaybackError] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement | null>(null);

  const source = cell.source.trim();
  const hasSource = Boolean(source) && isAllowedMediaUrl(source);
  const kind = resolveMediaKind(cell);
  const playbackSrc = React.useMemo(
    () => (hasSource ? mediaPlaybackUrl(source) : ""),
    [hasSource, source]
  );

  React.useEffect(() => {
    setPlaybackError(false);
  }, [playbackSrc]);

  function clearError() {
    setError("");
    setPlaybackError(false);
  }

  function openEditor(nextPanel: "upload" | "url") {
    setPanel(nextPanel);
    setUrlDraft(cell.mediaSource === "url" ? source : "");
    setEditing(true);
    clearError();
  }

  async function handleFile(file: File | undefined) {
    if (!file || locked || uploading) return;
    clearError();
    if (!notebookId) {
      setError("请先打开并保存笔记，再上传本地文件");
      return;
    }
    setUploading(true);
    try {
      const result = await uploadNotebookMedia(notebookId, file);
      onChange({
        source: result.url,
        mediaKind: "auto",
        mediaSource: "upload",
        mediaName: result.name,
        mediaSize: result.size,
      });
      setEditing(false);
    } catch (uploadError) {
      setError(`上传失败：${errMsg(uploadError)}`);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function applyUrl() {
    if (locked) return;
    const url = urlDraft.trim();
    if (!url) {
      setError("请输入音频或视频链接");
      return;
    }
    if (!isAllowedMediaUrl(url)) {
      setError("仅支持 http(s) 链接、data:audio/video 或本系统上传的媒体地址");
      return;
    }
    clearError();
    onChange({
      source: url,
      mediaKind: "auto",
      mediaSource: "url",
      mediaName: displayName({ ...cell, source: url }),
      mediaSize: undefined,
    });
    setEditing(false);
  }

  function removeMedia() {
    if (locked) return;
    clearError();
    onChange({
      source: "",
      mediaName: undefined,
      mediaSize: undefined,
      mediaSource: undefined,
    });
    setEditing(false);
  }

  const kindSelect = (
    <div className="flex shrink-0 items-center gap-1.5">
      <span className="text-[11px] text-slate-500">播放元素</span>
      <Select
        value={cell.mediaKind ?? "auto"}
        disabled={locked}
        onValueChange={(value) => onChange({ mediaKind: value as MediaKind })}
      >
        <SelectTrigger
          className="h-7 w-[100px] border-slate-200 text-xs"
          aria-label="媒体播放元素"
          title="自动按文件扩展名识别音频或视频，也可手动指定"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="auto">自动识别</SelectItem>
          <SelectItem value="audio">音频</SelectItem>
          <SelectItem value="video">视频</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );

  const showEditor = editing || !hasSource;

  return (
    <div className="border-t border-slate-100 px-3 py-2.5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {kindSelect}
          {hasSource && (
            <>
              <span className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-700">
                {kind === "audio" ? <AudioLines className="size-3" /> : <Film className="size-3" />}
                {kind === "audio" ? "音频" : "视频"}
              </span>
              <span className="max-w-[320px] truncate text-xs text-slate-600" title={displayName(cell)}>
                {displayName(cell)}
              </span>
              {cell.mediaSize != null && (
                <span className="text-[11px] text-slate-400">
                  {formatMediaSize(cell.mediaSize)}
                </span>
              )}
              <span className="text-[11px] text-slate-400">
                {cell.mediaSource === "url" ? "外部链接" : "本地文件"}
              </span>
            </>
          )}
        </div>
        {hasSource && !locked && (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-slate-600 hover:bg-slate-100"
              onClick={() => openEditor(cell.mediaSource === "url" ? "url" : "upload")}
            >
              <RefreshCw className="mr-1 size-3" /> 更换
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-rose-600 hover:bg-rose-50"
              onClick={removeMedia}
            >
              <Trash2 className="mr-1 size-3" /> 移除
            </Button>
          </div>
        )}
      </div>

      {error && (
        <div className="mb-2 rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-700">
          {error}
        </div>
      )}

      {hasSource && !showEditor ? (
        <div>
          {kind === "audio" ? (
            <audio
              key={playbackSrc}
              src={playbackSrc}
              controls
              preload="metadata"
              className="w-full"
              onError={() => setPlaybackError(true)}
            />
          ) : (
            <video
              key={playbackSrc}
              src={playbackSrc}
              controls
              playsInline
              preload="metadata"
              className="max-h-[420px] w-full rounded-lg bg-slate-950"
              onError={() => setPlaybackError(true)}
            />
          )}
          {playbackError && (
            <div className="mt-2 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
              媒体加载失败，请检查链接是否可访问、是否为浏览器支持的格式，或登录态是否已过期。
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
          <div className="mb-3 flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              disabled={locked}
              className={`flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md text-xs transition-colors ${
                panel === "upload"
                  ? "bg-emerald-50 font-medium text-emerald-700"
                  : "text-slate-500 hover:text-slate-700"
              }`}
              onClick={() => {
                setPanel("upload");
                clearError();
              }}
            >
              <Upload className="size-3.5" /> 上传本地文件
            </button>
            <button
              type="button"
              disabled={locked}
              className={`flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md text-xs transition-colors ${
                panel === "url"
                  ? "bg-emerald-50 font-medium text-emerald-700"
                  : "text-slate-500 hover:text-slate-700"
              }`}
              onClick={() => {
                setPanel("url");
                clearError();
              }}
            >
              <Link2 className="size-3.5" /> 使用 URL
            </button>
          </div>

          {panel === "upload" ? (
            <div
              onDragOver={(event) => {
                if (locked || uploading) return;
                if (Array.from(event.dataTransfer.types).includes("Files")) {
                  event.preventDefault();
                  event.stopPropagation();
                  setDragOver(true);
                }
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(event) => {
                if (locked || uploading) return;
                if (event.dataTransfer.files.length === 0) return;
                event.preventDefault();
                event.stopPropagation();
                setDragOver(false);
                void handleFile(event.dataTransfer.files[0]);
              }}
              className={`flex flex-col items-center justify-center rounded-lg border border-dashed px-4 py-6 text-center transition-colors ${
                dragOver
                  ? "border-emerald-400 bg-emerald-50"
                  : "border-slate-300 bg-white"
              }`}
            >
              <input
                ref={fileRef}
                type="file"
                accept={MEDIA_ACCEPT}
                disabled={locked || uploading}
                className="hidden"
                onChange={(event) => void handleFile(event.target.files?.[0])}
              />
              <Video className="mb-2 size-6 text-teal-600" />
              <div className="text-xs font-medium text-slate-700">
                {uploading ? "上传中…" : "点击选择或拖拽音频 / 视频文件到此处"}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                支持 MP3 / WAV / M4A / FLAC / MP4 / WebM / MOV 等，单个文件最大 100 MB
              </div>
              {!locked && !uploading && (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3 h-7 text-xs"
                  onClick={() => fileRef.current?.click()}
                >
                  选择文件
                </Button>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <input
                value={urlDraft}
                disabled={locked}
                onChange={(event) => setUrlDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    applyUrl();
                  }
                }}
                placeholder="https://example.com/demo.mp4 或 .mp3"
                aria-label="媒体链接"
                className="h-8 min-w-0 flex-1 rounded border border-slate-200 bg-white px-2.5 text-xs text-slate-800 outline-none focus:border-emerald-400 disabled:bg-slate-50"
              />
              {!locked && (
                <Button
                  size="sm"
                  className="h-8 shrink-0 px-3 text-xs"
                  onClick={applyUrl}
                >
                  加载
                </Button>
              )}
            </div>
          )}
          <div className="mt-2 text-[11px] text-slate-400">
            一个「媒体」单元同时支持音频与视频：自动按扩展名识别，也可手动指定播放元素。
          </div>
        </div>
      )}
    </div>
  );
}

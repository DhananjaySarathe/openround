import React, { useState } from 'react';
import { Check, Copy, FileCode2 } from 'lucide-react';

interface MarkdownViewProps {
  content: string;
  availableFiles?: string[];
  activeFilePath?: string;
  onApplyCode?: (targetFile: string, code: string) => void;
}

function renderInlineFormatting(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <code
          key={idx}
          className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[12px] text-slate-900"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length >= 2) {
      return (
        <em key={idx} className="italic text-slate-700">
          {part.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function detectFileHint(
  info: string,
  codeBody: string,
  availableFiles?: string[],
  fallback?: string
): {
  targetFile?: string;
  cleanCode: string;
} {
  const fencePath = info.match(/(?:path=|file=)?([a-zA-Z0-9_./-]+\.[a-zA-Z0-9]+)/);
  if (fencePath?.[1]) {
    return { targetFile: fencePath[1], cleanCode: codeBody };
  }

  const lines = codeBody.split('\n');
  const firstLine = lines[0]?.trim() || '';
  const commentMatch = firstLine.match(/^(?:\/\/|#|--|\/\*)\s*FILE:\s*([^\s*]+)/i);
  if (commentMatch?.[1]) {
    return {
      targetFile: commentMatch[1].trim(),
      cleanCode: lines.slice(1).join('\n').replace(/^\n/, ''),
    };
  }

  if (fallback && availableFiles?.includes(fallback)) {
    return { targetFile: fallback, cleanCode: codeBody };
  }
  return { targetFile: availableFiles?.[0], cleanCode: codeBody };
}

function CodeFenceBlock({
  info,
  rawCode,
  availableFiles,
  activeFilePath,
  onApplyCode,
}: {
  info: string;
  rawCode: string;
  availableFiles?: string[];
  activeFilePath?: string;
  onApplyCode?: (targetFile: string, code: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [applied, setApplied] = useState(false);
  const { targetFile, cleanCode } = detectFileHint(info, rawCode, availableFiles, activeFilePath);
  const langTag = info.split(/\s+/)[0] || 'code';

  const handleCopy = () => {
    navigator.clipboard.writeText(cleanCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleApply = () => {
    if (!onApplyCode || !targetFile) return;
    onApplyCode(targetFile, cleanCode);
    setApplied(true);
    setTimeout(() => setApplied(false), 2200);
  };

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-100/80 px-3 py-1.5 text-[11px] text-slate-600">
        <span className="font-mono font-medium text-slate-700">
          {targetFile && onApplyCode ? `${langTag} • ${targetFile}` : langTag}
        </span>
        <div className="flex items-center gap-2">
          {onApplyCode && targetFile && (
            <button
              type="button"
              onClick={handleApply}
              className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-700 transition hover:bg-indigo-100"
            >
              {applied ? <Check className="h-3 w-3" /> : <FileCode2 className="h-3 w-3" />}
              {applied ? `Applied to ${targetFile}` : `Apply to ${targetFile}`}
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded px-2 py-1 font-medium text-slate-600 transition hover:bg-slate-200/70 hover:text-slate-900"
          >
            {copied ? <Check className="h-3 w-3 text-green-700" /> : <Copy className="h-3 w-3" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[12.5px] leading-relaxed text-slate-900">
        <code>{cleanCode}</code>
      </pre>
    </div>
  );
}

export function MarkdownView({
  content,
  availableFiles,
  activeFilePath,
  onApplyCode,
}: MarkdownViewProps) {
  const segments = content.split(/```([^\n]*)\n([\s\S]*?)```/g);
  const elements: React.ReactNode[] = [];

  for (let i = 0; i < segments.length; i += 3) {
    const prose = segments[i] || '';
    const fenceInfo = segments[i + 1];
    const fenceCode = segments[i + 2];

    if (prose.trim()) {
      const lines = prose.split('\n');
      let listItems: string[] = [];

      const flushList = (keyBase: string) => {
        if (listItems.length === 0) return;
        elements.push(
          <ul key={keyBase} className="my-2 list-disc space-y-1.5 pl-5 text-slate-700">
            {listItems.map((li, idx) => (
              <li key={idx} className="max-w-[70ch] leading-relaxed">
                {renderInlineFormatting(li)}
              </li>
            ))}
          </ul>
        );
        listItems = [];
      };

      lines.forEach((line, lIdx) => {
        const trimmed = line.trim();
        if (!trimmed) {
          flushList(`ul-${i}-${lIdx}`);
          return;
        }
        if (trimmed.startsWith('### ')) {
          flushList(`ul-${i}-${lIdx}`);
          elements.push(
            <h4 key={`h3-${i}-${lIdx}`} className="mt-5 mb-1.5 text-sm font-semibold text-slate-900">
              {renderInlineFormatting(trimmed.slice(4))}
            </h4>
          );
        } else if (trimmed.startsWith('## ')) {
          flushList(`ul-${i}-${lIdx}`);
          elements.push(
            <h3
              key={`h2-${i}-${lIdx}`}
              className="mt-5 mb-2 border-b border-slate-200 pb-1 text-[15px] font-semibold text-slate-900"
            >
              {renderInlineFormatting(trimmed.slice(3))}
            </h3>
          );
        } else if (trimmed.startsWith('# ')) {
          flushList(`ul-${i}-${lIdx}`);
          elements.push(
            <h2 key={`h1-${i}-${lIdx}`} className="mt-5 mb-2 text-base font-bold text-slate-900">
              {renderInlineFormatting(trimmed.slice(2))}
            </h2>
          );
        } else if (/^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
          listItems.push(trimmed.replace(/^([-*]|\d+\.)\s+/, ''));
        } else {
          flushList(`ul-${i}-${lIdx}`);
          elements.push(
            <p key={`p-${i}-${lIdx}`} className="my-2 max-w-[70ch] leading-relaxed text-slate-700">
              {renderInlineFormatting(trimmed)}
            </p>
          );
        }
      });
      flushList(`ul-end-${i}`);
    }

    if (fenceCode !== undefined) {
      elements.push(
        <CodeFenceBlock
          key={`code-${i}`}
          info={fenceInfo || ''}
          rawCode={fenceCode.replace(/\n$/, '')}
          availableFiles={availableFiles}
          activeFilePath={activeFilePath}
          onApplyCode={onApplyCode}
        />
      );
    }
  }

  return <div className="text-[13.5px] break-words">{elements}</div>;
}

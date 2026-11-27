import { useEffect, useRef } from 'react';
import { Compartment, EditorState } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  rectangularSelection,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import {
  bracketMatching,
  HighlightStyle,
  foldGutter,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { python } from '@codemirror/lang-python';
import { javascript } from '@codemirror/lang-javascript';
import { cpp } from '@codemirror/lang-cpp';
import { java } from '@codemirror/lang-java';
import { rust } from '@codemirror/lang-rust';
import { go } from '@codemirror/lang-go';
import { sql } from '@codemirror/lang-sql';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';

export interface CursorPositionInfo {
  line: number;
  col: number;
  totalLines: number;
}

interface CodeEditorProps {
  filePath: string;
  languageHint: string;
  value: string;
  readOnly?: boolean;
  fontSize?: number;
  onChange: (nextValue: string) => void;
  onCursorChange?: (pos: CursorPositionInfo) => void;
  onRunShortcut?: () => void;
  onSaveShortcut?: () => void;
}

// Crisp LeetCode / GitHub-Light high-contrast daylight syntax palette (all >= 4.8:1 contrast on #fff)
const leetCodeDaylightHighlight = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword, tags.moduleKeyword, tags.modifier],
    color: '#cf222e',
    fontWeight: '600',
  },
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.definition(tags.function(tags.variableName)),
    ],
    color: '#6639ba',
    fontWeight: '600',
  },
  {
    tag: [tags.className, tags.typeName, tags.namespace, tags.definition(tags.typeName)],
    color: '#0550ae',
    fontWeight: '600',
  },
  {
    tag: [tags.string, tags.special(tags.string), tags.regexp],
    color: '#047857',
  },
  {
    tag: [tags.number, tags.integer, tags.float, tags.bool, tags.null, tags.atom],
    color: '#9a3412',
    fontWeight: '500',
  },
  {
    tag: [tags.propertyName, tags.attributeName],
    color: '#1e40af',
  },
  {
    tag: [tags.operator, tags.punctuation],
    color: '#334155',
  },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: '#57606a',
    fontStyle: 'italic',
  },
]);

function buildDaylightEditorTheme(fontSizePx: number) {
  return EditorView.theme(
    {
      '&': {
        backgroundColor: '#ffffff',
        color: '#0f172a',
        fontSize: `${fontSizePx}px`,
      },
      '.cm-content': {
        caretColor: '#1d4ed8',
        padding: '14px 0 88px 0',
      },
      '.cm-line': {
        padding: '0 16px 0 12px',
      },
      '.cm-gutters': {
        backgroundColor: '#f8fafc',
        borderRight: '1px solid #e2e8f0',
        color: '#64748b',
        minWidth: '48px',
      },
      '.cm-lineNumbers .cm-gutterElement': {
        padding: '0 10px 0 12px',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: '#1d4ed8',
        borderLeftWidth: '2px',
      },
      '&.cm-focused .cm-matchingBracket': {
        backgroundColor: '#dbeafe',
        outline: '1px solid #93c5fd',
        color: '#1e3a8a',
      },
      '.cm-selectionMatch': {
        backgroundColor: '#fef08a80',
        outline: '1px solid #eab30866',
      },
      '.cm-foldPlaceholder': {
        backgroundColor: '#f1f5f9',
        border: '1px solid #cbd5e1',
        color: '#334155',
        padding: '0 6px',
        borderRadius: '4px',
      },
    },
    { dark: false }
  );
}

function resolveLanguageExtension(filePath: string, languageHint: string) {
  const lowerPath = filePath.toLowerCase();
  const lowerLang = languageHint.toLowerCase();

  if (lowerPath.endsWith('.py') || lowerLang.includes('python')) return python();
  if (lowerPath.endsWith('.ts') || lowerPath.endsWith('.tsx')) {
    return javascript({ typescript: true, jsx: lowerPath.endsWith('.tsx') });
  }
  if (lowerPath.endsWith('.js') || lowerPath.endsWith('.mjs') || lowerPath.endsWith('.jsx')) {
    return javascript({ jsx: lowerPath.endsWith('.jsx') });
  }
  if (/\.(cpp|cc|cxx|hpp|h|c)$/.test(lowerPath) || lowerLang === 'c++' || lowerLang === 'cpp') {
    return cpp();
  }
  if (lowerPath.endsWith('.java') || lowerPath.endsWith('.cs') || lowerPath.endsWith('.kt')) {
    return java();
  }
  if (lowerPath.endsWith('.rs') || lowerLang.includes('rust')) return rust();
  if (lowerPath.endsWith('.go') || lowerLang === 'go' || lowerLang === 'golang') return go();
  if (lowerPath.endsWith('.sql') || lowerLang.includes('sql')) return sql();
  if (lowerPath.endsWith('.json')) return json();
  if (lowerPath.endsWith('.md')) return markdown();
  if (lowerPath.endsWith('.html')) return html();
  if (lowerPath.endsWith('.css')) return css();

  if (lowerLang.includes('typescript')) return javascript({ typescript: true });
  if (lowerLang.includes('javascript')) return javascript();
  if (lowerLang.includes('java') || lowerLang.includes('c#')) return java();
  return [];
}

export function CodeEditor({
  filePath,
  languageHint,
  value,
  readOnly = false,
  fontSize = 14,
  onChange,
  onCursorChange,
  onRunShortcut,
  onSaveShortcut,
}: CodeEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langCompRef = useRef(new Compartment());
  const readOnlyCompRef = useRef(new Compartment());
  const themeCompRef = useRef(new Compartment());

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCursorRef = useRef(onCursorChange);
  onCursorRef.current = onCursorChange;
  const onRunRef = useRef(onRunShortcut);
  onRunRef.current = onRunShortcut;
  const onSaveRef = useRef(onSaveShortcut);
  onSaveRef.current = onSaveShortcut;

  useEffect(() => {
    if (!containerRef.current) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        rectangularSelection(),
        history(),
        foldGutter(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        highlightSelectionMatches(),
        themeCompRef.current.of(buildDaylightEditorTheme(fontSize)),
        syntaxHighlighting(leetCodeDaylightHighlight, { fallback: true }),
        langCompRef.current.of(resolveLanguageExtension(filePath, languageHint)),
        readOnlyCompRef.current.of(EditorState.readOnly.of(readOnly)),
        EditorView.contentAttributes.of({
          'aria-label': `Code editor for ${filePath}`,
          spellcheck: 'false',
        }),
        keymap.of([
          {
            key: 'Mod-Enter',
            run: () => {
              onRunRef.current?.();
              return true;
            },
          },
          {
            key: 'Mod-s',
            run: () => {
              onSaveRef.current?.();
              return true;
            },
          },
          indentWithTab,
          ...closeBracketsKeymap,
          ...searchKeymap,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
          if (update.selectionSet || update.docChanged) {
            const head = update.state.selection.main.head;
            const lineObj = update.state.doc.lineAt(head);
            onCursorRef.current?.({
              line: lineObj.number,
              col: head - lineObj.from + 1,
              totalLines: update.state.doc.lines,
            });
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: containerRef.current,
    });
    viewRef.current = view;

    const initialLine = view.state.doc.lineAt(0);
    onCursorRef.current?.({
      line: initialLine.number,
      col: 1,
      totalLines: view.state.doc.lines,
    });

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentText = view.state.doc.toString();
    if (currentText !== value) {
      view.dispatch({
        changes: { from: 0, to: currentText.length, insert: value },
      });
    }
  }, [value, filePath]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        langCompRef.current.reconfigure(resolveLanguageExtension(filePath, languageHint)),
        readOnlyCompRef.current.reconfigure(EditorState.readOnly.of(readOnly)),
        themeCompRef.current.reconfigure(buildDaylightEditorTheme(fontSize)),
      ],
    });
  }, [filePath, languageHint, readOnly, fontSize]);

  return <div ref={containerRef} className="h-full w-full overflow-hidden bg-white" />;
}

import Markdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import runbook from "../../../../docs/task/runbook.md?raw";

export default function RunbookContent({ sourceUrl }: { sourceUrl: string }) {
  return (
    <article className="space-y-3 leading-relaxed [overflow-wrap:anywhere] [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mt-6 [&_h2]:border-b [&_h2]:pb-1 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:mt-4 [&_h3]:font-semibold [&_a]:underline [&_a]:underline-offset-2 [&_code]:font-mono [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:text-xs [&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:list-disc [&_ul]:pl-6 [&_li]:my-1 [&_th]:border [&_th]:bg-muted [&_th]:p-2 [&_th]:text-left [&_td]:border [&_td]:p-2">
      <Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        urlTransform={(url) => {
          const allowed = defaultUrlTransform(url);
          return allowed ? new URL(allowed, sourceUrl).href : undefined;
        }}
        components={{
          a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
          table: ({ node: _node, ...props }) => (
            <div className="overflow-x-auto">
              <table {...props} className="w-full border-collapse" />
            </div>
          ),
        }}
      >
        {runbook}
      </Markdown>
    </article>
  );
}

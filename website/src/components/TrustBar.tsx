import { motion, useReducedMotion } from "framer-motion";
import { Command, Cpu, Database, LockOpen } from "lucide-react";

const PROOFS = [
  {
    icon: Cpu,
    title: "Built with Rust & Tauri v2",
    body: "Native desktop binary with instant launch and a fraction of Electron's memory footprint.",
  },
  {
    icon: Database,
    title: "100% Local SQLite",
    body: "Your books, bookmarks, and keystroke telemetry never leave your hard drive. No accounts required.",
  },
  {
    icon: Command,
    title: "Keyboard-First ⌘K",
    body: "Command palette and ergonomic shortcuts let you jump chapters, switch themes, and drill without touching the mouse.",
  },
  {
    icon: LockOpen,
    title: "MIT Open Source",
    body: "Audit every line on GitHub, build from source, or install free via Homebrew and GitHub Releases.",
  },
];

export function TrustBar() {
  const prefersReducedMotion = useReducedMotion() ?? false;

  return (
    <section className="border-t border-white/[0.06] py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PROOFS.map((item, idx) => {
            const Icon = item.icon;
            return (
              <motion.div
                key={item.title}
                initial={prefersReducedMotion ? false : { opacity: 0, y: 18 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.35 }}
                transition={{ duration: 0.5, delay: idx * 0.08, ease: [0.22, 1, 0.36, 1] }}
                className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-5"
              >
                <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.10] bg-white/[0.04] text-zinc-200">
                  <Icon className="h-4 w-4" />
                </div>
                <h3 className="mt-4 text-sm font-semibold text-white">{item.title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">{item.body}</p>
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

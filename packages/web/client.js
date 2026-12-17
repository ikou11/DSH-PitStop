// dsh 0.3 web module entry. React and the authenticated transport belong to the host.
window.__ModuleLoader__.load({
  id: "dsh-pitstop",
  factory(require) {
    const { createElement: h, useEffect, useState } = require("react");
    return {
      inject: ["slots", "remote", "remote.pluginManager"],
      apply(ctx) {
        function Overview({ view }) {
          const [rows, setRows] = useState(null);
          const [error, setError] = useState(false);
          useEffect(() => {
            if (view === "summary") return;
            let active = true;
            ctx.remote.pluginManager
              .listBundles({})
              .then((result) => {
                if (!active) return;
                if (result.ok)
                  setRows(
                    result.value.filter((row) => row.enabled || row.installed),
                  );
                else setError(true);
              })
              .catch(() => {
                if (active) setError(true);
              });
            return () => {
              active = false;
            };
          }, [view]);
          if (view === "summary")
            return h("span", null, "DSH-PitStop · 插件诊断与恢复");
          return h(
            "section",
            { "data-testid": "pitstop-overview" },
            h("h2", null, "DSH-PitStop"),
            error
              ? "无法读取插件清单"
              : !rows
                ? "正在读取…"
                : h(
                    "ul",
                    null,
                    rows.map((row) =>
                      h(
                        "li",
                        { key: row.name },
                        row.name,
                        " · ",
                        row.version || "—",
                        row.enabled ? " · 已启用" : " · 未启用",
                      ),
                    ),
                  ),
          );
        }
        ctx.slots.inject("plugins.bundle.config", () =>
          ctx.slots.register(
            {
              name: "plugins.bundle.config",
              key: "dsh-pitstop",
            },
            Overview,
          ),
        );
      },
    };
  },
});

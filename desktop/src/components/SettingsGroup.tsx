// A box with a title around the settings that belong together.

interface SettingsGroupProps {
  title: string;
  children: React.ReactNode;
}

export function SettingsGroup({ title, children }: SettingsGroupProps) {
  return (
    <section className="settings-group" aria-label={title}>
      <h3 className="settings-group__title">{title}</h3>
      {children}
    </section>
  );
}

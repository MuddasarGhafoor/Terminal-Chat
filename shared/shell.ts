// The shell behind the terminal screen: a handful of everyday commands on a
// small pretend file system in memory. Nothing here touches the real computer.

export interface ShellResult {
  lines: string[];
  /** Empty the screen first. */
  clear?: boolean;
  /** Go back to following the log. */
  follow?: boolean;
  /** Start over with the boot sequence. */
  restart?: boolean;
}

type Entry = string | Dir;
interface Dir {
  [name: string]: Entry;
}

const HOST = "localhost";
const USER = "user";
const HOME = `/home/${USER}`;
const KERNEL = "6.9.4-generic";

const fileSystem = (): Dir => ({
  bin: {},
  boot: {},
  etc: {
    hostname: `${HOST}\n`,
    hosts: "127.0.0.1\tlocalhost\n::1\t\tlocalhost ip6-localhost\n",
    "os-release": 'NAME="Linux"\nID=linux\nPRETTY_NAME="Linux 24.04 LTS"\nVERSION_ID="24.04"\n',
    fstab: "UUID=5f1c-9a2e  /      ext4  defaults  0 1\nUUID=77b0-13cd  /home  ext4  defaults  0 2\n",
  },
  home: {
    [USER]: {
      ".bashrc": "alias ll='ls -l'\nexport EDITOR=nano\n",
      ".profile": '[ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc"\n',
      Documents: { "todo.txt": "- check the backups\n- update packages\n- clean up /tmp\n" },
      Downloads: { "packages.list": "openssl\ncurl\nca-certificates\nlibsqlite3-0\n" },
      scripts: { "update.sh": "#!/bin/sh\nset -e\napt-get update\napt-get -y upgrade\n" },
      "notes.txt": "nightly jobs run at 02:30\nlogs are kept for 14 days\n",
    },
  },
  tmp: {},
  usr: { bin: {}, lib: {}, share: {} },
  var: {
    log: {
      "boot.log": "[  OK  ] Reached target Basic System.\n[  OK  ] Started Network Service.\n",
      "dpkg.log": "status installed openssl:amd64 3.0.13\nstatus installed curl:amd64 8.5.0\n",
    },
  },
});

const HELP: ReadonlyArray<[string, string]> = [
  ["cat FILE", "print a file"],
  ["cd [DIR]", "change the directory"],
  ["clear", "clear the screen"],
  ["date", "print the date and time"],
  ["df", "show the free disk space"],
  ["echo TEXT", "print a line of text"],
  ["exit", "leave the shell"],
  ["free", "show the memory in use"],
  ["grep TEXT FILE", "print the lines with a text"],
  ["history", "list the commands used so far"],
  ["journalctl -f", "follow the system log"],
  ["ls [-la] [DIR]", "list a directory"],
  ["mkdir DIR", "make a directory"],
  ["ps", "list the running processes"],
  ["pwd", "print the current directory"],
  ["rm [-r] FILE", "remove a file"],
  ["touch FILE", "make an empty file"],
  ["uname [-a]", "print system information"],
  ["uptime", "show how long the system runs"],
  ["whoami", "print the user name"],
];
const NAMES = ["cat", "cd", "clear", "date", "df", "echo", "exit", "free", "grep", "head", "help",
  "history", "hostname", "id", "journalctl", "ls", "mkdir", "ps", "pwd", "reboot", "rm", "sudo",
  "tail", "touch", "uname", "uptime", "wc", "whoami"];

const pad = (value: string | number, width: number) => String(value).padStart(width);
const isDir = (entry: Entry | undefined): entry is Dir => typeof entry === "object";
const has = (dir: Dir, name: string) => Object.prototype.hasOwnProperty.call(dir, name);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const clock = (d: Date) => [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");

/** Split a command line into words; quotes keep spaces together. */
function words(line: string): string[] {
  const found: string[] = [];
  for (const part of line.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []) {
    found.push(part.replace(/"([^"]*)"|'([^']*)'/g, (_all, a, b) => a ?? b ?? ""));
  }
  return found;
}

export class Shell {
  private root = fileSystem();
  private cwd = HOME;
  private startedAt = Date.now();
  readonly history: string[] = [];

  prompt(): string {
    const inHome = this.cwd === HOME || this.cwd.startsWith(`${HOME}/`);
    return `${USER}@${HOST}:${inHome ? `~${this.cwd.slice(HOME.length)}` : this.cwd}$`;
  }

  run(line: string): ShellResult {
    const text = line.trim();
    if (!text) return { lines: [] };
    if (this.history[this.history.length - 1] !== text) this.history.push(text);
    const result: ShellResult = { lines: [] };
    for (const command of text.split(/\s*(?:;|&&)\s*/)) {
      const step = this.pipeline(command);
      if (step.clear) result.lines = [];
      result.lines.push(...step.lines);
      result.clear ||= step.clear;
      result.follow ||= step.follow;
      result.restart ||= step.restart;
    }
    return result;
  }

  /** Finish a command or file name, as far as there is only one way to go on. */
  complete(line: string): string {
    const start = line.lastIndexOf(" ") + 1;
    const word = line.slice(start);
    let options: string[];
    let typed = word;
    if (!line.slice(0, start).trim()) {
      options = NAMES.map((name) => `${name} `);
    } else {
      const slash = word.lastIndexOf("/") + 1;
      typed = word.slice(slash);
      const dir = this.find(word.slice(0, slash) || ".");
      if (!isDir(dir)) return line;
      options = Object.keys(dir)
        .filter((name) => typed.startsWith(".") || !name.startsWith("."))
        .map((name) => (isDir(dir[name]) ? `${name}/` : `${name} `));
    }
    options = options.filter((option) => option.startsWith(typed));
    if (!options.length) return line;
    let common = options[0];
    for (const option of options) {
      while (!option.startsWith(common)) common = common.slice(0, -1);
    }
    return line.slice(0, line.length - typed.length) + common;
  }

  private resolve(path: string): string {
    const full = path === "~" || path.startsWith("~/") ? HOME + path.slice(1) : path;
    const parts = full.startsWith("/") ? [] : this.cwd.split("/").filter(Boolean);
    for (const part of full.split("/")) {
      if (part === "..") parts.pop();
      else if (part && part !== ".") parts.push(part);
    }
    return `/${parts.join("/")}`;
  }

  private find(path: string): Entry | undefined {
    let entry: Entry | undefined = this.root;
    for (const part of this.resolve(path).split("/").filter(Boolean)) {
      if (!isDir(entry) || !has(entry, part)) return undefined;
      entry = entry[part];
    }
    return entry;
  }

  /** The directory a path is in, and its last part. */
  private parent(path: string): [Dir | null, string] {
    const full = this.resolve(path);
    const cut = full.lastIndexOf("/");
    const dir = this.find(full.slice(0, cut) || "/");
    return [isDir(dir) ? dir : null, full.slice(cut + 1)];
  }

  private pipeline(line: string): ShellResult {
    const [first, ...filters] = line.split(/\s*\|\s*/);
    const result = this.command(words(first));
    for (const filter of filters) {
      result.lines = this.command(words(filter), result.lines).lines;
    }
    return result;
  }

  private command([name, ...args]: string[], input?: string[]): ShellResult {
    const out = (...lines: string[]): ShellResult => ({ lines });
    const flags = args.filter((a) => /^-./.test(a)).join("");
    const rest = args.filter((a) => !/^-./.test(a));
    const now = new Date();
    const minutes = Math.floor((Date.now() - this.startedAt) / 60_000);

    switch (name) {
      case undefined:
        return out();
      case "help":
        return out(...HELP.map(([use, text]) => `  ${use.padEnd(16)}${text}`));
      case "pwd":
        return out(this.cwd);
      case "whoami":
        return out(USER);
      case "hostname":
        return out(HOST);
      case "id":
        return out(`uid=1000(${USER}) gid=1000(${USER}) groups=1000(${USER}),100(users)`);
      case "echo":
        return out(args.join(" ").replace(/\$HOME\b/g, HOME).replace(/\$USER\b/g, USER));
      case "clear":
        return { lines: [], clear: true };
      case "exit":
      case "logout":
      case "reboot":
        this.cwd = HOME;
        return { lines: [], clear: true, restart: true };
      case "history":
        return out(...this.history.map((text, i) => `${pad(i + 1, 5)}  ${text}`));
      case "date":
        return out(
          `${DAYS[now.getDay()]} ${MONTHS[now.getMonth()]} ${pad(now.getDate(), 2)} ${clock(now)} ${now.getFullYear()}`
        );
      case "uptime":
        return out(` ${clock(now)} up ${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")},  1 user,  load average: 0.21, 0.17, 0.11`);
      case "uname":
        return out(flags.includes("a") ? `Linux ${HOST} ${KERNEL} #1 SMP PREEMPT_DYNAMIC x86_64 GNU/Linux` : flags.includes("r") ? KERNEL : "Linux");
      case "df":
        return out(
          "Filesystem     1K-blocks      Used Available Use% Mounted on",
          "/dev/sda2      102626232  41288664  56078304  43% /",
          "/dev/sda3      306106620 118204936 172279564  41% /home",
          "tmpfs            8142716      1204   8141512   1% /run"
        );
      case "free":
        return out(
          "               total        used        free      shared  buff/cache   available",
          "Mem:        16285432     3912204     7821640      214380     4551588    11830512",
          "Swap:        2097148           0     2097148"
        );
      case "ps":
        return out(
          "    PID TTY          TIME CMD",
          "      1 ?        00:00:03 systemd",
          "    412 ?        00:00:01 systemd-journald",
          "    688 ?        00:00:00 sshd",
          "   1204 pts/0    00:00:00 bash",
          "   1931 pts/0    00:00:00 ps"
        );
      case "journalctl":
        return flags.includes("f") || args.includes("--follow")
          ? { lines: [], follow: true }
          : out(...String(this.find("/var/log/boot.log") ?? "").trimEnd().split("\n"));
      case "sudo":
        return out(`${USER} is not in the sudoers file.`);
      case "cd": {
        const target = rest[0] ?? "~";
        const entry = this.find(target);
        if (entry === undefined) return out(`bash: cd: ${target}: No such file or directory`);
        if (!isDir(entry)) return out(`bash: cd: ${target}: Not a directory`);
        this.cwd = this.resolve(target);
        return out();
      }
      case "ll":
        return this.list(rest, "-l");
      case "ls":
        return this.list(rest, flags);
      case "cat":
      case "head":
      case "tail":
      case "wc":
      case "grep":
        return this.print(name, name === "grep" ? rest.slice(1) : rest, rest[0] ?? "", input);
      case "touch":
      case "mkdir":
        return out(...rest.flatMap((path) => this.make(name, path)));
      case "rm":
      case "rmdir":
        return out(...rest.flatMap((path) => this.remove(name, path, flags.includes("r") || name === "rmdir")));
      default:
        return out(`${name}: command not found`);
    }
  }

  private list(paths: string[], flags: string): ShellResult {
    const lines: string[] = [];
    const targets = paths.length ? paths : ["."];
    for (const path of targets) {
      const entry = this.find(path);
      if (entry === undefined) {
        lines.push(`ls: cannot access '${path}': No such file or directory`);
        continue;
      }
      const dir: Dir = isDir(entry) ? entry : { [path]: entry };
      const names = Object.keys(dir)
        .filter((name) => flags.includes("a") || !name.startsWith("."))
        .sort((a, b) => a.replace(/^\./, "").localeCompare(b.replace(/^\./, "")));
      if (targets.length > 1 && isDir(entry)) lines.push(`${path}:`);
      if (!flags.includes("l")) {
        if (names.length) lines.push(names.join("  "));
        continue;
      }
      if (isDir(entry)) lines.push(`total ${names.length * 4}`);
      for (const name of names) {
        const item = dir[name];
        const size = isDir(item) ? 4096 : item.length;
        const mode = isDir(item) ? "drwxr-xr-x 2" : name.endsWith(".sh") ? "-rwxr-xr-x 1" : "-rw-r--r-- 1";
        const owner = this.resolve(path).startsWith(HOME) ? USER : "root";
        lines.push(`${mode} ${owner} ${owner} ${pad(size, 5)} Jan 12 09:14 ${name}`);
      }
    }
    return { lines };
  }

  /** Commands that print a file, or the output of the command before a `|`. */
  private print(name: string, files: string[], needle: string, input?: string[]): ShellResult {
    const lines: string[] = [];
    const show = (text: string[]) => {
      if (name === "head") lines.push(...text.slice(0, 10));
      else if (name === "tail") lines.push(...text.slice(-10));
      else if (name === "grep") lines.push(...text.filter((line) => line.includes(needle)));
      else if (name === "wc") {
        const all = text.join("\n");
        lines.push([text.length, all.split(/\s+/).filter(Boolean).length, all.length].map((n) => pad(n, 7)).join(" "));
      } else lines.push(...text);
    };
    if (!files.length) {
      if (input) show(input);
      else lines.push(`${name}: missing file operand`);
    }
    for (const path of files) {
      const entry = this.find(path);
      if (entry === undefined) lines.push(`${name}: ${path}: No such file or directory`);
      else if (isDir(entry)) lines.push(`${name}: ${path}: Is a directory`);
      else if (entry) show(entry.replace(/\n$/, "").split("\n"));
    }
    return { lines };
  }

  private make(name: string, path: string): string[] {
    const verb = name === "mkdir" ? "create directory" : "touch";
    const [dir, base] = this.parent(path);
    if (!dir) return [`${name}: cannot ${verb} '${path}': No such file or directory`];
    if (!this.writable(path)) return [`${name}: cannot ${verb} '${path}': Permission denied`];
    if (has(dir, base)) return name === "mkdir" ? [`mkdir: cannot create directory '${path}': File exists`] : [];
    dir[base] = name === "mkdir" ? {} : "";
    return [];
  }

  private remove(name: string, path: string, recursive: boolean): string[] {
    const entry = this.find(path);
    const [dir, base] = this.parent(path);
    if (entry === undefined || !dir) return [`${name}: cannot remove '${path}': No such file or directory`];
    if (isDir(entry) && !recursive) return [`rm: cannot remove '${path}': Is a directory`];
    const inside = `${this.cwd}/`.startsWith(`${this.resolve(path)}/`);
    if (!this.writable(path) || inside) return [`${name}: cannot remove '${path}': Permission denied`];
    delete dir[base];
    return [];
  }

  private writable(path: string): boolean {
    const full = this.resolve(path);
    return full.startsWith(`${HOME}/`) || full.startsWith("/tmp/");
  }
}

import type { CommandFileSystem } from './commands.ts';

/** 偽のファイルシステムに置くエントリです。 */
type FakeFileSystemDefinition = {
  /** 存在するディレクトリです。 */
  readonly directories?: readonly string[];

  /** 実行可能な通常ファイルです。 */
  readonly executables?: readonly string[];

  /** 実行できない通常ファイルです。 */
  readonly files?: readonly string[];

  /** シンボリックリンクとrealpath後の値です。 */
  readonly links?: Readonly<Record<string, string>>;
};

/** 指定したエントリだけが存在する偽のファイルシステムを作成します。 */
const createFileSystem = ({
  directories = [],
  executables = [],
  files = [],
  links = {},
}: FakeFileSystemDefinition): CommandFileSystem => {
  const existing = new Set([...directories, ...executables, ...files]);

  return {
    isExecutableFile: (target) => executables.includes(target),
    realpath: (target) => {
      const linked = links[target];

      if (linked !== undefined) {
        return linked;
      }

      if (existing.has(target)) {
        return target;
      }

      throw new Error(`ENOENT: ${target}`);
    },
  };
};

export { createFileSystem };
export type { FakeFileSystemDefinition };

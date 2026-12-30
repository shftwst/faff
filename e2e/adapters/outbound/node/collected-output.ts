// Gathers what a program writes to one of its streams, to be read as text once the program has ended.

export const collect = (stream: NodeJS.ReadableStream): { readonly text: () => string } => {
  const chunks: Buffer[] = [];
  stream.on("data", (chunk: Buffer) => chunks.push(chunk));
  return { text: () => Buffer.concat(chunks).toString("utf8") };
};

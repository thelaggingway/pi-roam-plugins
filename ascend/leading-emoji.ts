const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const emoji = /^\p{RGI_Emoji}$/v;

export function leadingEmoji(name: string) {
	const first = graphemes.segment(name).containing(0)?.segment;
	return first && emoji.test(first)
		? { badge: first, label: name.slice(first.length).trimStart() }
		: { badge: undefined, label: name };
}

// INPUT: PTY 环形缓冲中的原始字节流、行数上限与字节预算上限。
// OUTPUT: 剥离 ANSI 转义序列、归并进度条清行/回车覆写与退格编辑后的纯文本尾部输出及截断标记。
// POS: 供只读终端感知能力把原始 PTY 字节转换为低噪声、可控预算的模型上下文文本。
package terminal

import (
	"strings"
	"unicode/utf8"
)

const (
	defaultReadTailLines = 120
	minReadTailLines     = 1
	maxReadTailLines     = 400

	defaultReadMaxBytes = 16 * 1024
	minReadMaxBytes     = 512
	maxReadMaxBytes     = 32 * 1024

	// 内部行编辑哨兵：仅在剥离 CSI 与行内模拟之间短暂存在，绝不泄漏到输出。
	sentinelEraseToEOL = 0x1e
	sentinelEraseLine  = 0x1f
)

// sanitizeTerminalOutput 清理原始 PTY 字节流并按行数与字节上限返回尾部可读文本。
func sanitizeTerminalOutput(raw []byte, tailLines int, maxBytes int) (output string, lineCount int, truncated bool) {
	if len(raw) == 0 {
		return "", 0, false
	}
	tailLines = clampDimension(tailLines, defaultReadTailLines, minReadTailLines, maxReadTailLines)
	maxBytes = clampDimension(maxBytes, defaultReadMaxBytes, minReadMaxBytes, maxReadMaxBytes)

	stripped := stripTerminalEscapeSequences(raw)
	lines := resolveTerminalLines(stripped)
	// 去除末尾纯空行，保留前文结构以便模型聚焦最近有效输出。
	for len(lines) > 0 && strings.TrimSpace(lines[len(lines)-1]) == "" {
		lines = lines[:len(lines)-1]
	}
	if len(lines) == 0 {
		return "", 0, false
	}

	if len(lines) > tailLines {
		lines = lines[len(lines)-tailLines:]
		truncated = true
	}

	joined := strings.Join(lines, "\n")
	if len(joined) > maxBytes {
		joined = truncateTailUTF8(joined, maxBytes)
		truncated = true
	}
	if joined == "" {
		return "", 0, truncated
	}
	return joined, strings.Count(joined, "\n") + 1, truncated
}

// stripTerminalEscapeSequences 移除 CSI、OSC、DCS/APC/PM/SOS 与常见双字节 ESC 控制序列，
// 并将清行序列（CSI K / CSI 0K / CSI 2K）映射为内部哨兵以正确还原进度条重绘。
func stripTerminalEscapeSequences(raw []byte) string {
	var b strings.Builder
	b.Grow(len(raw))

	for i := 0; i < len(raw); {
		ch := raw[i]
		if ch != 0x1b {
			if ch >= 0x20 && ch != 0x7f || ch == '\n' || ch == '\r' || ch == '\t' || ch == '\b' {
				if ch < utf8.RuneSelf {
					b.WriteByte(ch)
					i++
				} else {
					r, width := utf8.DecodeRune(raw[i:])
					if r != utf8.RuneError || width > 1 {
						b.WriteRune(r)
					}
					i += width
				}
			} else {
				i++
			}
			continue
		}

		if i+1 >= len(raw) {
			break
		}
		next := raw[i+1]
		switch next {
		case '[':
			// CSI: ESC [ <params/intermediates> <final byte 0x40-0x7E>
			paramStart := i + 2
			i += 2
			var finalByte byte
			for i < len(raw) {
				c := raw[i]
				i++
				if c >= 0x40 && c <= 0x7e {
					finalByte = c
					break
				}
			}
			if finalByte == 'K' {
				param := string(raw[paramStart : i-1])
				switch param {
				case "", "0":
					b.WriteByte(sentinelEraseToEOL)
				case "2":
					b.WriteByte(sentinelEraseLine)
				}
			}
		case ']':
			// OSC: ESC ] ... (BEL | ESC \)
			i += 2
			for i < len(raw) {
				if raw[i] == 0x07 {
					i++
					break
				}
				if raw[i] == 0x1b && i+1 < len(raw) && raw[i+1] == '\\' {
					i += 2
					break
				}
				i++
			}
		case 'P', '_', '^', 'X':
			// DCS / APC / PM / SOS: 终止于 ST (ESC \)
			i += 2
			for i < len(raw) {
				if raw[i] == 0x1b && i+1 < len(raw) && raw[i+1] == '\\' {
					i += 2
					break
				}
				i++
			}
		case '(', ')', '*', '+', '-', '.', '/':
			i += 3
		default:
			i += 2
		}
	}
	return b.String()
}

// resolveTerminalLines 处理 \r\n、单行 \r 覆写、CSI K 清行与 \b 退格。
func resolveTerminalLines(text string) []string {
	text = strings.ReplaceAll(text, "\r\n", "\n")
	rawLines := strings.Split(text, "\n")
	resolved := make([]string, 0, len(rawLines))
	for _, rawLine := range rawLines {
		resolved = append(resolved, applyLineEdits(rawLine))
	}
	return resolved
}

func applyLineEdits(line string) string {
	var buf []rune
	cursor := 0
	for _, r := range line {
		switch r {
		case '\r':
			cursor = 0
		case '\b':
			if cursor > 0 {
				cursor--
			}
		case sentinelEraseToEOL:
			if cursor < len(buf) {
				buf = buf[:cursor]
			}
		case sentinelEraseLine:
			buf = buf[:0]
			cursor = 0
		default:
			if cursor < len(buf) {
				buf[cursor] = r
			} else {
				buf = append(buf, r)
			}
			cursor++
		}
	}
	return strings.TrimRight(string(buf), " \t")
}

// truncateTailUTF8 在 UTF-8 字符边界上截取末尾不超过 maxBytes 的切片，尽量对齐行首。
func truncateTailUTF8(text string, maxBytes int) string {
	if len(text) <= maxBytes {
		return text
	}
	start := len(text) - maxBytes
	for start < len(text) && !utf8.RuneStart(text[start]) {
		start++
	}
	if nl := strings.IndexByte(text[start:], '\n'); nl >= 0 && start+nl+1 < len(text) {
		start += nl + 1
	}
	return text[start:]
}

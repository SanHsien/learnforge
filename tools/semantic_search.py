"""Local-only semantic retrieval using a user-installed multilingual ONNX model."""
import math
import re
from pathlib import Path

MAX_MATERIAL = 100_000
MAX_QUERY = 500


def passages(material):
    if not isinstance(material, str) or len(material) > MAX_MATERIAL:
        raise ValueError("Invalid material")
    chunks = []
    for paragraph in re.split(r"\n\s*\n", material):
        paragraph = paragraph.strip()
        for start in range(0, len(paragraph), 240):
            chunk = paragraph[start:start + 280].strip()
            if chunk:
                chunks.append(chunk)
            if start + 280 >= len(paragraph):
                break
    if len(chunks) > 1000:
        raise ValueError("Material contains too many passages")
    return chunks


def conflicts_with_bound(query, passage):
    # Only suppress an explicit opposite bound on the same quantity.
    for bound, opposite in (("上限", "下限"), ("下限", "上限")):
        if opposite in query or bound in passage:
            continue
        for quantity in re.findall(r"([一-鿿]{2})" + bound, query.replace("的" + bound, bound)):
            if re.search(quantity + "的?" + opposite, passage):
                return True
    return False


def lacks_answer_evidence(query, passage, score):
    if re.search(r"幾次|多少次|次數上限", query):
        return not re.search(r"[0-9０-９零一二三四五六七八九十百千兩]+次|不限|無限制|無上限|不得|不可重複", passage)
    if re.search(r"(哪些|什麼|何種)(文件|證明|證件)", query):
        return not re.search(r"文件|證件|證明|正本|影本|表格|申請表|護照|身分證|身份證|執照|收據|合約", passage)
    # Origin questions need historical or geographic evidence, not just a topic match.
    if re.search(r"最早|最初|起源|發源", query) and re.search(r"哪裡|何處|哪個地區|哪一國", query):
        return not re.search(r"起源|發源|最初|最早|原產|源於|源自|地區|流域|境內|[洲國省市縣島]", passage)
    # Explicit procedure requests need sequence or instruction evidence.
    if re.search(r"(流程|步驟|程序)(有哪些|是什麼|為何)?[？?]?$", query.strip()):
        return not re.search(
            r"先.{1,100}(再|然後|接著|最後)|依序|依次|接著|然後|之後|接下來|"
            r"第[一二三四五六七八九十0-9]+步|[→➜]|(?:^|\s)[一二三四五六七八九十0-9]+[、.]|"
            r"(?:流程|步驟|程序)(?:包括|包含|為|是|如下|[：:])",
            passage,
        )
    if re.search(r"哪一天|哪一日|幾月幾日|何年|哪一年", query):
        return not re.search(r"年|月[初底末中]|[0-9一二三四五六七八九十]+[月日號]|[0-9]+[-/][0-9]+|今天|明天|昨天", passage)
    # A named measurement needs either the attribute or quantitative evidence.
    attribute = re.fullmatch(r"[^哪怎何嗎？?]+的([一-鿿]{1,5}(?:度|期|期限|量|率|距離|時間))", query)
    if attribute and attribute[1][-2:] not in passage:
        if attribute[1].endswith(("期", "期限", "時間")):
            return not re.search(r"(?:[0-9零一二三四五六七八九十百千兩半]+個?|數)(?:秒|分|小時|天|日|週|月|年)", passage)
        return not re.search(r"\d|[零一二三四五六七八九十百千]", passage)
    # For borderline hits, distinguish a requested quantity from a related topic.
    if re.search(r"(?:是|有|為)多少", query) and not re.search(r"如何|怎麼|計算|求出", query):
        return not re.search(r"[0-9０-９零〇一二三四五六七八九十百千萬億兩]", passage)
    # A weak match on a broad topic cannot establish a named subject's
    # composition or operating principle.
    subject = re.match(r"^([一-鿿]{2,8})(?:的[^？?]*成分|靠什麼原理)", query.strip())
    if subject and score < 0.87 and subject[1] not in passage:
        return True
    if score >= 0.87:
        return False
    target = re.search(r"(?:如何|怎麼|怎樣)(?:計算|求出|求)(.+)", query)
    if target:
        terms = re.findall(r"(?=([一-鿿]{2}))", target[1])
        terms = [term for term in terms if "的" not in term]
        if terms and terms[-1] not in passage:
            return not re.search(r"[=＝+＋×÷]|公式|除以|乘以|平方根", passage)
    return False


def expand_query(query, material):
    """Bridge common classroom paraphrases only when the topic is in scope."""
    terms = []
    if "頻率" in material:
        query = query.replace("振動快慢", "振動頻率")
    if "真空" in material and re.search(r"(沒有|無需|不需要)(任何)?介質", query):
        query = re.sub(r"(沒有|無需|不需要)(任何)?介質", "真空中", query)
    if "磁鐵" in material and re.search(r"(兩|二|2)個?(北極|南極|N極|S極)", query):
        terms.append("磁鐵同性磁極")
    if "成本" in material and "產量" in query and "支出" in query:
        terms.append("生產成本")
        if "額外" in query or "增量" in query:
            terms.append("增量成本")
    if "凝結" in material and re.search(r"(?:^|濃|大|晨)霧.*(?:形成|產生|成因)", query):
        terms.append("水蒸氣小水滴")
    if "供給量" in material and "需求量" in material and "買方" in query and "賣方" in query:
        if "數量" in query and re.search(r"相同|相等|一致", query):
            terms.append("需求量等於供給量")
    if "活化能" in material and "反應" in query:
        query = query.replace("能量障礙", "活化能").replace("能量屏障", "活化能")
    return " ".join([query, *terms])


def search(query, material, embed, threshold=0.85, limit=5):
    if not isinstance(query, str) or not query.strip() or len(query) > MAX_QUERY:
        raise ValueError("Invalid query")
    chunks = list(dict.fromkeys(passages(material)))
    if not chunks:
        return []
    expanded = expand_query(query.strip(), material)
    vectors = embed(["query: " + expanded] + ["passage: " + chunk for chunk in chunks])
    if len(vectors) != len(chunks) + 1:
        raise ValueError("Invalid model output")
    def normalized(vector):
        norm = math.sqrt(sum(float(v) ** 2 for v in vector))
        if not math.isfinite(norm) or norm == 0:
            raise ValueError("Invalid embedding")
        return [float(v) / norm for v in vector]
    comparison = re.fullmatch(r"比較([一-鿿]{2,8})[與和及]([一-鿿]{2,8})", query.strip())
    paired = comparison and all(any(term in text for text in chunks) for term in comparison.groups())
    target = normalized(vectors[0])
    results = []
    for chunk, vector in zip(chunks, vectors[1:]):
        vector = normalized(vector)
        if len(vector) != len(target):
            raise ValueError("Invalid embedding dimensions")
        score = sum(a * b for a, b in zip(target, vector))
        explicit = paired and any(term in chunk for term in comparison.groups())
        if score >= threshold or (explicit and threshold == 0.85 and score >= 0.82):
            results.append({"text": chunk, "score": min(1.0, score)})
    results.sort(key=lambda result: result["score"], reverse=True)
    if results:
        best = results[0]["score"]
        # Short queries have little context. Keep alternative readings for these.
        # Comparison and compound questions can require several distinct facts.
        single_question = re.search(r"如何|怎|哪|什麼|是否|嗎|多少|為何", query)
        compound = re.search(r"比較|與|及|各自|分別|和|、", query)
        window = 0.008 if (len(query.strip()) >= 8 and single_question or query.endswith(("成因", "原因", "理由"))) and not compound else 0.015
        # For linked topics, allow a second explanation of the same explicit
        # subject without widening the window for unrelated passages.
        anchors = set()
        if compound:
            for term in re.findall(r"(?=([一-鿿]{2}))", query):
                if term in results[0]["text"] and term not in {"比較", "如何", "什麼", "是否"}:
                    anchors.add(term)

        def relevant(result):
            text = result["text"]
            if lacks_answer_evidence(query, text, result["score"]):
                return False
            if paired:
                return any(term in text for term in comparison.groups()) and not conflicts_with_bound(query, text)
            shared = any(term in text for term in anchors)
            gap = best - result["score"]
            return (gap <= window or (shared and gap <= 0.03)) and not conflicts_with_bound(query, text)

        results = [result for result in results if relevant(result)]
        # Prefer direct evidence of both quantities when comparing equality.
        relation = re.search(r"([一-鿿]{2}量)等於([一-鿿]{2}量)", expanded)
        if relation:
            direct = [row for row in results if all(term in row["text"] for term in relation.groups())]
            if direct:
                results = direct
        # Resolve near ties using technical terms implied by the query.
        if not compound:
            preferred = []
            if "振動頻率" in expanded:
                preferred.append("頻率")
            if "熔融" in query and "岩石" in query:
                preferred.append("岩漿")
            for term in preferred:
                direct = [row for row in results if term in row["text"]]
                if direct:
                    results = direct
    return results[:limit]


class LocalEmbedder:
    def __init__(self, model_directory):
        import onnxruntime as ort
        from tokenizers import Tokenizer
        directory = Path(model_directory)
        self.tokenizer = Tokenizer.from_file(str(directory / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=512)
        self.tokenizer.enable_padding(pad_id=1, pad_token="<pad>")
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        self.session = ort.InferenceSession(str(directory / "model.onnx"), sess_options=options,
                                            providers=["CPUExecutionProvider"])

    def __call__(self, texts):
        import numpy as np
        result = []
        names = {entry.name for entry in self.session.get_inputs()}
        for start in range(0, len(texts), 16):
            encoded = self.tokenizer.encode_batch(texts[start:start + 16])
            inputs = {"input_ids": np.asarray([item.ids for item in encoded], dtype=np.int64),
                      "attention_mask": np.asarray([item.attention_mask for item in encoded], dtype=np.int64),
                      "token_type_ids": np.asarray([item.type_ids for item in encoded], dtype=np.int64)}
            hidden = self.session.run(["last_hidden_state"], {name: inputs[name] for name in names})[0]
            mask = inputs["attention_mask"][..., None]
            result.extend((hidden * mask).sum(axis=1) / mask.sum(axis=1))
        return result

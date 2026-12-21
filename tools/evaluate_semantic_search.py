import argparse
from pathlib import Path

from semantic_search import LocalEmbedder, search

MATERIAL = [
    "熱能會從高溫傳向低溫。",
    "植物透過光合作用製造養分。",
    "三角形內角和為一百八十度。",
    "地球繞著太陽公轉。",
    "水在標準大氣壓下攝氏一百度沸騰。",
]
QUERIES = [
    "溫度差如何影響熱傳遞",
    "綠色生物如何產生食物",
    "三個角加起來是幾度",
    "我們的行星環繞哪顆恆星",
    "開水的沸點是多少",
    "如何預訂機票",
    "電腦密碼忘記怎麼辦",
    "銀行利率怎麼算",
]


HELD_OUT_MATERIAL = [
    "月球的引力主要造成潮汐。",
    "血液中的紅血球運送氧氣。",
    "碳酸鈣與酸反應會產生二氧化碳。",
    "正方形面積是邊長的平方。",
]
HELD_OUT_QUERIES = [
    "海水漲退的原因",
    "人體如何運輸氧",
    "石灰石遇酸會釋出什麼氣體",
    "已知邊長怎麼求正方形面積",
    "如何修理腳踏車",
    "如何拍攝照片",
]

EXTENDED_MATERIAL = [
    "蒸發時液體表面分子逸出成為氣體。",
    "水蒸氣遇冷凝結成小水滴。",
    "蒸發會吸收周圍熱量，使剩餘液體降溫。",
    "電流通過導線會產生磁場。",
    "長方形面積等於長乘寬。",
    "酸鹼中和反應通常產生鹽和水。",
]
EXTENDED_CASES = [
    ("蒸發的過程與冷卻效果", (0, 2)),
    ("霧是怎麼形成的", (1,)),
    ("如何計算矩形面積", (4,)),
    ("通電後為什麼會有磁力", (3,)),
    ("中和作用的生成物", (5,)),
    ("如何辦理護照", ()),
    ("如何求圓的周長", ()),
]



INDEPENDENT_SETS = [
    (
        "physics",
        [
            "聲音由物體振動產生，透過介質傳播。",
            "光線在真空中仍能傳播。",
            "凸透鏡可使平行光線會聚。",
            "磁鐵同性相斥、異性相吸。",
        ],
        [
            ("聲波在沒有空氣的地方能傳遞嗎", (0,)),
            ("什麼東西可以在沒有介質時傳播", (1,)),
            ("凸透鏡怎樣改變光的方向", (2,)),
            ("兩個北極接近會怎樣", (3,)),
            ("怎樣計算光速", ()),
            ("如何測量音量的分貝數", ()),
        ],
    ),
    (
        "finance",
        [
            "單利只以本金計算利息。",
            "複利將前期利息併入本金再計息。",
            "通貨膨脹使貨幣購買力下降。",
            "分散投資可減少個別資產的風險。",
        ],
        [
            ("利息也會再生利息的計息方式", (1,)),
            ("物價上升時同樣的錢能買多少商品", (2,)),
            ("如何避免將所有資產押在單一標的", (3,)),
            ("比較單利和複利的計算原理", (0, 1)),
            ("如何計算匯率", ()),
            ("台灣現在的政策利率是多少", ()),
        ],
    ),
]



FRESH_SETS = [
    (
        "biology",
        [
            "腎臟過濾血液並調節體內水分與電解質。",
            "肺泡是肺部氣體交換的主要場所。",
            "胰島素促進細胞攝取葡萄糖，使血糖下降。",
            "疫苗訓練免疫系統辨識特定病原體。",
            "消化酵素將食物中的大分子分解為較小分子。",
            "小腸絨毛增加吸收營養的表面積。",
        ],
        [
            ("哪個器官負責清除血液廢物並維持水分平衡", (0,)),
            ("吸進的氧氣主要在哪裡進入血液", (1,)),
            ("哪一種激素可以降低血液中的糖濃度", (2,)),
            ("預防接種如何讓身體認得病菌", (3,)),
            ("食物分解及養分吸收各有哪些構造或物質參與", (4, 5)),
            ("如何判斷骨折的位置", ()),
            ("肺癌的五年存活率是多少", ()),
            ("紅血球的平均壽命", ()),
        ],
    ),
    (
        "economics",
        [
            "機會成本是選擇某方案時放棄的最佳替代方案價值。",
            "需求價格彈性衡量需求量對價格變動的敏感程度。",
            "市場均衡發生在供給量等於需求量時。",
            "價格上限低於均衡價格時可能造成短缺。",
            "固定成本不隨短期產量變化。",
            "邊際成本是多生產一單位所增加的成本。",
        ],
        [
            ("選擇工作而不繼續進修所犧牲的最佳替代利益叫什麼", (0,)),
            ("售價漲百分之一時購買量的反應如何衡量", (1,)),
            ("買方想買的數量和賣方願賣的數量相同時稱什麼", (2,)),
            ("政府把最高售價訂得比市場均衡還低會有什麼結果", (3,)),
            ("比較產量不變動的支出與額外生產一件商品的增量支出", (4, 5)),
            ("今年國內生產毛額是多少", ()),
            ("如何計算所得稅", ()),
            ("價格下限會造成什麼現象", ()),
        ],
    ),
]


RELATIVE_HOLDOUT_SETS = [('chemistry',
  ['催化劑降低反應所需的活化能。', '氧化反應涉及電子的失去。', '還原反應涉及電子的獲得。', '溶液的酸鹼值低於七時通常呈酸性。', '電解利用電能驅動化學反應。'],
  [('什麼物質能加快反應而降低能量障礙', (0,)),
   ('比較氧化還原時電子轉移的方向', (1, 2)),
   ('酸性溶液的pH有何特徵', (3,)),
   ('如何透過電流促成化學變化', (4,)),
   ('氯化鈉的熔點是多少', ()),
   ('如何計算分子量', ())]),
 ('statistics',
  ['中位數將排序後的資料分成兩半。', '標準差衡量資料偏離平均數的程度。', '相關係數衡量兩變數的線性關聯程度。', '隨機抽樣可降低選樣偏誤。', '信賴區間反映估計值的不確定性。'],
  [('把數值由小到大排列後中間的位置代表什麼', (0,)),
   ('如何衡量觀測值圍繞算術平均的分散程度', (1,)),
   ('兩變量是否一起呈線性變動用什麼指標', (2,)),
   ('選取研究對象如何減少人為偏差', (3,)),
   ('比較描述估計不確定性與資料離散程度的概念', (1, 4)),
   ('如何計算卡方檢定的自由度', ()),
   ('如何建立神經網路', ())])]


TRANSFER_SETS = [
    ("geology", [
        "岩漿冷卻凝固後形成火成岩。",
        "沉積物經壓密和膠結形成沉積岩。",
        "變質岩是原有岩石受高溫高壓改變而成。",
        "風化使地表岩石逐漸破碎。",
    ], [
        ("熔融的岩石降溫後變成哪一類岩石", (0,)),
        ("砂泥如何壓實成岩", (1,)),
        ("高壓與高溫怎麼改變原來的岩石", (2,)),
        ("岩石在地表慢慢碎裂叫什麼", (3,)),
        ("比較火成岩及沉積岩的形成", (0, 1)),
        ("如何計算岩石的密度", ()),
        ("地球的年齡是多少", ()),
        ("玄武岩的礦物成分有哪些", ()),
    ]),
    ("networking", [
        "網域名稱系統將網域名稱解析成 IP 位址。",
        "路由器負責在不同網路間轉送封包。",
        "防火牆依規則允許或阻擋網路流量。",
        "傳輸層安全協定可加密連線，保護傳輸中的資料。",
    ], [
        ("網址中的主機名稱如何轉成 IP", (0,)),
        ("哪種設備能把封包送到另一個網路", (1,)),
        ("按規則過濾流量的是什麼", (2,)),
        ("怎樣避免連線中的資料被偷看", (3,)),
        ("比較路由器與防火牆的工作", (1, 2)),
        ("如何計算網路延遲", ()),
        ("目前寬頻月租費是多少", ()),
        ("光纖靠什麼原理傳光", ()),
    ]),
    ("music", [
        "音高由振動頻率決定。",
        "聲音的強弱與振幅有關。",
        "音色讓人辨別不同樂器演奏的相同音符。",
        "節拍器幫助演奏者維持穩定速度。",
    ], [
        ("振動快慢影響聲音的哪個特性", (0,)),
        ("振幅與聲音大小的關係", (1,)),
        ("同一個音怎麼聽出是哪種樂器", (2,)),
        ("練琴要保持速度穩定可以用什麼工具", (3,)),
        ("音高和聲音強弱各由什麼決定", (0, 1)),
        ("標準音的頻率是多少赫茲", ()),
        ("如何計算弦長", ()),
        ("鋼琴有多少琴鍵", ()),
    ]),
]


CROSS_DOMAIN = [
    ("astronomy", [
        "月食時地球位於太陽與月球之間，月球進入地球陰影。",
        "日食時月球遮住太陽。",
        "地球自轉造成晝夜交替。",
        "地軸傾斜配合公轉造成四季變化。",
    ], [
        ("月亮進入地球影子叫什麼", (0,)),
        ("太陽被月亮擋住是什麼現象", (1,)),
        ("白天黑夜為何輪流出現", (2,)),
        ("春夏秋冬的成因", (3,)),
        ("比較日食與月食", (0, 1)),
        ("下一次日食在哪一天", ()),
        ("木星的衛星有哪些", ()),
        ("太陽表面的溫度", ()),
    ]),
    ("cooking", [
        "酵母發酵釋放二氧化碳讓麵糰膨脹。",
        "揉麵使麵筋形成網狀結構。",
        "蛋白打發時空氣被包入形成泡沫。",
        "澱粉與水一起加熱會糊化，使湯汁變稠。",
    ], [
        ("麵糰發起來靠哪種氣體", (0,)),
        ("揉麵怎麼影響麵筋", (1,)),
        ("為什麼攪打蛋白會有泡泡", (2,)),
        ("如何讓湯的質地濃稠", (3,)),
        ("揉麵和酵母發酵分別有何功能", (0, 1)),
        ("麵包應烤幾分鐘", ()),
        ("酵母的保存期限", ()),
        ("蛋黃含有什麼維生素", ()),
    ]),
]

RESERVE = [
    ("optics", [
        "凹面鏡能使平行光匯聚。",
        "凸面鏡提供較廣的視野。",
        "平面鏡形成等大的虛像。",
        "白光通過三稜鏡會分散成多種色光。",
    ], [
        ("哪種鏡子可以集中平行光束", (0,)),
        ("想看見更大範圍該選哪種鏡面", (1,)),
        ("平面鏡裡的影像有多大", (2,)),
        ("怎樣把白光分成不同顏色", (3,)),
        ("比較凹面鏡與凸面鏡的作用", (0, 1)),
        ("平面鏡的製作流程", ()),
        ("哪種玻璃最耐熱", ()),
        ("紅光波長是多少", ()),
    ]),
]


APPLIED_SETS = [
    ("library", [
        "索書號標示圖書在書架上的排列位置。",
        "預約服務讓讀者排隊等候已借出的書。",
        "續借可以延長圖書的借閱期限。",
        "館際合作讓讀者取得其他圖書館的資料。",
    ], [
        ("找書架上的位置要看什麼編號", (0,)),
        ("想借的書被借走了如何排隊", (1,)),
        ("如何延後還書日期", (2,)),
        ("怎麼向別的圖書館取得資料", (3,)),
        ("比較預約和續借", (1, 2)),
        ("續借最多幾次", ()),
        ("辦借書證需要哪些文件", ()),
        ("圖書館的開放時間", ()),
    ]),
    ("textiles", [
        "棉纖維來自棉花種子表面的絨毛。",
        "羊毛纖維表面的鱗片使它容易氈縮。",
        "平織是經紗與緯紗交替上下穿過。",
        "針織利用連續線圈互相套接。",
    ], [
        ("棉的纖維從植物哪裡來", (0,)),
        ("為何羊毛容易氈縮", (1,)),
        ("經緯紗輪流上下交錯是哪種織法", (2,)),
        ("哪種織法把線圈套在一起", (3,)),
        ("比較平織與針織", (2, 3)),
        ("羊毛衣的清洗步驟", ()),
        ("棉花最早在哪裡種植", ()),
        ("蠶絲的主要成分", ()),
    ]),
    ("mapping", [
        "等高線連接海拔相同的地點。",
        "比例尺表示圖上距離與實際距離的比例。",
        "圖例解釋地圖符號的意義。",
        "指北針標示地圖上的北方。",
    ], [
        ("高度一樣的地方用什麼線連起來", (0,)),
        ("圖上長度如何換成真實距離", (1,)),
        ("看不懂地圖上的符號應查哪裡", (2,)),
        ("從地圖上怎麼辨認北方", (3,)),
        ("比較圖例和比例尺", (1, 2)),
        ("這張地圖是哪一年出版的", ()),
        ("地圖由誰繪製", ()),
        ("經度的起點在哪裡", ()),
    ]),
]


def evaluate(samples, cases, embed, show_details=True):
    if not samples or not cases:
        raise ValueError("Evaluation requires material and test cases")
    if any(type(i) is not int or not 0 <= i < len(samples)
           for _, indices in cases for i in indices):
        raise ValueError("Invalid expected material index")
    material = '\n\n'.join(samples)
    passed = 0
    for index, (query, expected_indices) in enumerate(cases):
        results = search(query, material, embed)
        expected = {samples[i] for i in expected_indices}
        actual = {result['text'] for result in results}
        correct = actual == expected
        passed += correct
        if show_details:
            print(index + 1, 'PASS' if correct else 'FAIL',
                  [(samples.index(result['text']), round(result['score'], 4))
                   for result in results])
    if show_details:
        print(f'{passed}/{len(cases)} passed')
    return passed


# Keep this acceptance baseline independent of the selected input fixtures.
SUMMARY_COUNTS = {
    'initial': 8, 'held-out': 6, 'extended': 7, 'physics': 6, 'finance': 6,
    'biology': 8, 'economics': 8, 'chemistry': 6, 'statistics': 7, 'geology': 8,
    'networking': 8, 'music': 8, 'astronomy': 8, 'cooking': 8, 'optics': 8,
    'library': 8, 'textiles': 8, 'mapping': 8,
}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('model_directory', type=Path)
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--applied', action='store_true')
    group.add_argument('--cross-domain', action='store_true')
    group.add_argument('--reserve', action='store_true')
    group.add_argument('--transfer', action='store_true', help='Run 24 cross-domain cases')
    group.add_argument('--all', action='store_true', help='Run the original 62 cases')
    group.add_argument('--held-out', action='store_true')
    group.add_argument('--extended', action='store_true')
    group.add_argument('--independent', action='store_true')
    group.add_argument('--fresh', action='store_true')
    group.add_argument('--relative-holdout', action='store_true')
    group.add_argument('--suite-summary', action='store_true',
                       help='Run all 134 cases and summarize each suite')
    args = parser.parse_args()
    samples, queries = (HELD_OUT_MATERIAL, HELD_OUT_QUERIES) if args.held_out else (MATERIAL, QUERIES)
    cases = [(query, (index,) if index < len(samples) else ())
             for index, query in enumerate(queries)]
    if args.extended:
        samples, cases = EXTENDED_MATERIAL, EXTENDED_CASES
    if args.applied:
        sets = APPLIED_SETS
    elif args.cross_domain:
        sets = CROSS_DOMAIN
    elif args.reserve:
        sets = RESERVE
    elif args.transfer:
        sets = TRANSFER_SETS
    elif args.all or args.suite_summary:
        def single_cases(samples, queries):
            return [(q, (i,) if i < len(samples) else ()) for i, q in enumerate(queries)]

        sets = [
            ('initial', MATERIAL, single_cases(MATERIAL, QUERIES)),
            ('held-out', HELD_OUT_MATERIAL, single_cases(HELD_OUT_MATERIAL, HELD_OUT_QUERIES)),
            ('extended', EXTENDED_MATERIAL, EXTENDED_CASES),
            *INDEPENDENT_SETS, *FRESH_SETS, *RELATIVE_HOLDOUT_SETS,
        ]
        if args.suite_summary:
            sets.extend([*TRANSFER_SETS, *CROSS_DOMAIN, *RESERVE, *APPLIED_SETS])
    elif args.independent or args.fresh or args.relative_holdout:
        sets = RELATIVE_HOLDOUT_SETS if args.relative_holdout else (FRESH_SETS if args.fresh else INDEPENDENT_SETS)
    else:
        return 0 if evaluate(samples, cases, LocalEmbedder(args.model_directory)) == len(cases) else 1
    if args.suite_summary:
        counts = {name: len(group) for name, _, group in sets}
        if len(counts) != len(sets) or counts != SUMMARY_COUNTS:
            raise ValueError('Incomplete suite summary: expected 134 cases across 18 distinct suites')
    embed = LocalEmbedder(args.model_directory)
    passed = total = 0
    for name, samples, cases in sets:
        if not args.suite_summary:
            print(name)
        matched = evaluate(samples, cases, embed, show_details=not args.suite_summary)
        if args.suite_summary:
            print(f'{name}: {matched}/{len(cases)} passed')
        passed += matched
        total += len(cases)
    print(f'{passed}/{total} total passed')
    return 0 if passed == total else 1



if __name__ == '__main__':
    raise SystemExit(main())

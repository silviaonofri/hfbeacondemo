"""Reference for the unit tests: the merge of the paper's analysis code (pipeline/pool_tickers.py
in https://github.com/silviaonofri/High-Frequency-Financial-Data-for-Public-Randomness):
heapq.merge on (timestamp, bit) tuples, one iterator per ticker in sorted order. Reads JSON {"streams": [[[t, bit], ...], ...]}
from stdin and prints the merged bits as a 0/1 string."""
import heapq
import json
import sys

data = json.load(sys.stdin)
iterators = [iter([(int(t), int(b)) for t, b in s]) for s in data["streams"]]
merged = heapq.merge(*iterators)
print("".join(str(b) for _, b in merged))

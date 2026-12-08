"""Saurav's host-only URL models (PhiUSIIL_Host_Only_Extension_Check.ipynb), copied where it matters.

The extension reproduces normalize_host(), host_features() and encode_hosts() in
extension/core/preprocess/url-host.js; tests/unit/url-host.test.mjs checks the JS against a golden
file written by models/export/build_saurav_host_packages.py with this module.
"""
import ipaddress
import json
import os
from urllib.parse import urlsplit

import numpy as np

try:  # xgboost must load its OpenMP runtime before torch does, or load_model segfaults (macOS wheels)
    import xgboost  # noqa: F401
except ImportError:
    pass
import torch
from torch import nn

PAD_ID, UNKNOWN_ID = 0, 1
MAX_HOST_CHARS = 253
LOG1P_COLUMNS = ["host_length", "host_dot_count", "last_label_length", "letter_count", "digit_count", "special_count"]


# --- notebook cell 2 -----------------------------------------------------------------------------
def normalize_host(raw_url):
    """Match this policy in the extension before computing model inputs."""
    parts = urlsplit(raw_url.strip())
    if parts.scheme.lower() not in ("http", "https") or not parts.hostname:
        raise ValueError("Expected an absolute HTTP(S) URL with a hostname.")
    return parts.hostname.lower().rstrip(".").removeprefix("www.")


# --- notebook cell 4 -----------------------------------------------------------------------------
def host_features(host):
    try:
        ipaddress.ip_address(host)
        is_ip = 1
    except ValueError:
        is_ip = 0

    length = len(host)
    letters = sum(char.isalpha() for char in host)
    digits = sum(char.isdigit() for char in host)
    special = sum(not char.isalnum() for char in host)
    return {
        "host_length": length,
        "host_is_ip": is_ip,
        "host_dot_count": 0 if is_ip else host.count("."),
        "last_label_length": 0 if is_ip else len(host.rsplit(".", 1)[-1]),
        "letter_count": letters, "letter_ratio": letters / length,
        "digit_count": digits, "digit_ratio": digits / length,
        "special_count": special, "special_ratio": special / length,
    }


def encode_hosts(values, vocabulary):
    output = np.full((len(values), MAX_HOST_CHARS), PAD_ID, dtype=np.int32)
    for row, host in enumerate(values):
        ids = [vocabulary.get(char, UNKNOWN_ID) for char in host[:MAX_HOST_CHARS]]
        output[row, :len(ids)] = ids or [UNKNOWN_ID]
    return output


# --- notebook cell 8 -----------------------------------------------------------------------------
class TabularMLP(nn.Module):
    def __init__(self, num_features, widths, dropout):
        super().__init__()
        layers = []
        for width in widths:
            layers.extend([nn.Linear(num_features, width), nn.ReLU(), nn.Dropout(dropout)])
            num_features = width
        self.network = nn.Sequential(*layers, nn.Linear(num_features, 1))

    def forward(self, features):
        return self.network(features).squeeze(-1)


class CharacterCNN(nn.Module):
    def __init__(self, vocabulary_size, channels, dropout, embedding_size=32):
        super().__init__()
        self.embedding = nn.Embedding(vocabulary_size, embedding_size, padding_idx=PAD_ID)
        self.convolutions = nn.ModuleList([
            nn.Conv1d(embedding_size, channels, kernel_size=3, padding=1),
            nn.Conv1d(embedding_size, channels, kernel_size=5, padding=2),
        ])
        self.head = nn.Sequential(nn.Dropout(dropout), nn.Linear(2 * channels, 1))

    def forward(self, token_ids):
        valid_positions = token_ids.ne(PAD_ID).unsqueeze(1)
        embedded = self.embedding(token_ids.long()).transpose(1, 2)
        embedded = embedded.masked_fill(~valid_positions, 0.0)
        pooled = []
        for convolution in self.convolutions:
            activations = torch.relu(convolution(embedded))
            activations = activations.masked_fill(~valid_positions, torch.finfo(activations.dtype).min)
            pooled.append(activations.amax(dim=2))
        return self.head(torch.cat(pooled, dim=1)).squeeze(-1)


class CharacterLSTM(nn.Module):
    def __init__(self, vocabulary_size, hidden_size, dropout, embedding_size=32):
        super().__init__()
        self.embedding = nn.Embedding(vocabulary_size, embedding_size, padding_idx=PAD_ID)
        self.lstm = nn.LSTM(embedding_size, hidden_size, batch_first=True)
        self.head = nn.Sequential(nn.Dropout(dropout), nn.Linear(hidden_size, 1))

    def forward(self, token_ids):
        embedded = self.embedding(token_ids.long())
        outputs, _ = self.lstm(embedded)
        last_token = token_ids.ne(PAD_ID).sum(dim=1) - 1
        batch_rows = torch.arange(token_ids.shape[0], device=token_ids.device)
        return self.head(outputs[batch_rows, last_token]).squeeze(-1)


# --- loading (safe: weights_only, allowlisted joblib, JSON) and scoring --------------------------
def load(folder, safe_joblib_load):
    meta = json.load(open(os.path.join(folder, "metadata.json"), encoding="utf-8"))
    name = meta["model"]
    if name == "xgb_host":
        from xgboost import XGBClassifier
        model = XGBClassifier()
        model.load_model(os.path.join(folder, meta["model_file"]))
        return {"name": name, "meta": meta, "model": model}
    cfg = meta["config"]
    if name == "cnn_host":
        model = CharacterCNN(meta["vocab_size"], cfg["widths"][0], cfg["dropout"], meta["embedding_size"])
    elif name == "lstm_host":
        model = CharacterLSTM(meta["vocab_size"], cfg["widths"][0], cfg["dropout"], meta["embedding_size"])
    elif name == "mlp_host":
        model = TabularMLP(len(meta["feature_names"]), cfg["widths"], cfg["dropout"])
    else:
        raise ValueError(name)
    model.load_state_dict(torch.load(os.path.join(folder, meta["model_file"]), map_location="cpu", weights_only=True))
    model.eval()
    out = {"name": name, "meta": meta, "model": model}
    if name == "mlp_host":
        out["scaler"] = safe_joblib_load(os.path.join(folder, meta["scaler_file"]))
    return out


def feature_frame(hosts):
    import pandas as pd
    return pd.DataFrame.from_records(map(host_features, hosts))


def mlp_inputs(features, meta, scaler):
    x = features.astype(np.float32).copy()
    x[meta["log1p_columns"]] = np.log1p(x[meta["log1p_columns"]])
    return scaler.transform(x)


def score_hosts(m, hosts, batch=4096):
    """Phishing probability for already normalized hosts, as the notebook computes it."""
    hosts = list(hosts)
    if m["name"] == "xgb_host":
        return m["model"].predict_proba(feature_frame(hosts))[:, 1]
    if m["name"] == "mlp_host":
        x = mlp_inputs(feature_frame(hosts), m["meta"], m["scaler"])
    else:
        x = encode_hosts(hosts, m["meta"]["vocabulary"])
    with torch.inference_mode():
        return np.concatenate([m["model"](torch.from_numpy(x[i:i + batch])).sigmoid().numpy()
                               for i in range(0, len(x), batch)])

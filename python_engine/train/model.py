import torch
import torch.nn as nn

class SignNet(nn.Module):
    def __init__(self, n_classes, feat=98, hid=128):
        super().__init__()
        self.lstm = nn.LSTM(feat, hid, batch_first=True, bidirectional=True)
        self.attn = nn.MultiheadAttention(2 * hid, num_heads=4, batch_first=True)
        self.drop = nn.Dropout(0.3)
        self.fc = nn.Linear(2 * hid, n_classes)

    def forward(self, x):                 # x: (batch, 30, 98)
        h, _ = self.lstm(x)               # temporal features, both directions
        a, _ = self.attn(h, h, h)         # self-attention: which frames matter
        return self.fc(self.drop((h + a).mean(dim=1)))

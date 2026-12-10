import torch
import os
import json
from model import SignNet

def export():
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    labels_file = os.path.join(base_dir, "labels.json")
    model_path = os.path.join(base_dir, "sign_model.pth")
    onnx_path = os.path.join(base_dir, "sign.onnx")
    
    with open(labels_file, "r") as f:
        labels = json.load(f)
        
    model = SignNet(len(labels))
    
    if not os.path.exists(model_path):
        print(f"Model {model_path} not found. Run train.py first.")
        return
        
    model.load_state_dict(torch.load(model_path, weights_only=True))
    model.eval()
    
    dummy_input = torch.randn(1, 30, 98)
    
    torch.onnx.export(
        model, 
        dummy_input, 
        onnx_path,
        input_names=["x"], 
        output_names=["logits"],
        dynamic_axes={"x": {0: "batch"}, "logits": {0: "batch"}}
    )
    print(f"Exported ONNX model to {onnx_path}")

if __name__ == "__main__":
    export()

//! Offline multilingual E5. Only the daemon's search worker opens the model.
use anyhow::{Context, Result, ensure};
use ort::{session::Session, value::Tensor};
use sentencepiece::{PieceWithId, SentencePieceProcessor};
use sha2::{Digest, Sha256};
use std::{fs::File, path::Path};

pub const DIM: usize = 384;
pub type Vector = [f32; DIM];
const WINDOW: usize = 224;
const OVERLAP: usize = 32;

pub struct Window {
    pub start: usize,
    pub vector: Vector,
}

pub struct Encoder {
    session: Session,
    tokenizer: SentencePieceProcessor,
    passage: Vec<u32>,
}

fn verify(path: &Path, expected: &str) -> Result<()> {
    let mut hash = Sha256::new();
    std::io::copy(&mut File::open(path)?, &mut hash)?;
    ensure!(
        format!("{:x}", hash.finalize()) == expected,
        "本地模型文件校验失败"
    );
    Ok(())
}

impl Encoder {
    pub fn open(dir: &Path) -> Result<Self> {
        let runtime = dir.join("onnxruntime.dll");
        let model = dir.join("model_quantized.onnx");
        let tokenizer = dir.join("sentencepiece.bpe.model");
        // Use only the pinned binaries beside the daemon, never the working directory or PATH.
        verify(
            &runtime,
            "114947d633e6844ce3c4b51ef6678f776628571d08a5763859c61642c8dcca9c",
        )?;
        verify(
            &model,
            "f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193",
        )?;
        verify(
            &tokenizer,
            "cfc8146abe2a0488e9e2a0c56de7952f7c11ab059eca145a0a727afce0db2865",
        )?;
        ort::init_from(runtime)?.commit();
        let session = Session::builder()?
            .with_execution_providers([ort::ep::CPU::default().with_arena_allocator(false).build()])
            .map_err(ort::Error::<()>::from)?
            .with_memory_pattern(false)
            .map_err(ort::Error::<()>::from)?
            .with_intra_threads(2)
            .map_err(ort::Error::<()>::from)?
            .with_intra_op_spinning(false)
            .map_err(ort::Error::<()>::from)?
            .commit_from_file(model)?;
        let tokenizer = SentencePieceProcessor::from_serialized_proto(&std::fs::read(tokenizer)?)?;
        let passage = tokenizer.encode("passage:")?.iter().map(token_id).collect();
        Ok(Self {
            session,
            tokenizer,
            passage,
        })
    }

    pub fn query(&mut self, text: &str) -> Result<Vector> {
        let mut ids = vec![0];
        ids.extend(
            self.tokenizer
                .encode(&format!("query: {text}"))?
                .iter()
                .map(token_id),
        );
        ids.push(2);
        ensure!(ids.len() <= 512, "查询过长");
        self.run(&ids)
    }

    pub fn passages(&mut self, text: &str) -> Result<Vec<Window>> {
        let encoding = self.tokenizer.encode(text)?;
        let ids = encoding.iter().map(token_id).collect::<Vec<_>>();
        let mut windows = Vec::new();
        for i in (0..ids.len()).step_by(WINDOW - OVERLAP) {
            let end = (i + WINDOW).min(ids.len());
            // Repeat the E5 passage prefix and XLM-R special tokens for every window.
            let mut tokens = vec![0];
            tokens.extend_from_slice(&self.passage);
            tokens.extend_from_slice(&ids[i..end]);
            tokens.push(2);
            windows.push(Window {
                start: encoding[i].span.0 as usize,
                vector: self.run(&tokens)?,
            });
            if end == ids.len() {
                break;
            }
        }
        Ok(windows)
    }

    fn run(&mut self, ids: &[u32]) -> Result<Vector> {
        let s = [1, ids.len()];
        let inputs = ort::inputs! {
            "input_ids" => Tensor::from_array((s, ids.iter().map(|&x| i64::from(x)).collect::<Vec<_>>()))?,
            "attention_mask" => Tensor::from_array((s, vec![1_i64; ids.len()]))?,
            "token_type_ids" => Tensor::from_array((s, vec![0_i64; ids.len()]))?,
        };
        let outputs = self.session.run(inputs)?;
        let (shape, hidden) = outputs
            .get("last_hidden_state")
            .context("缺少模型输出")?
            .try_extract_tensor::<f32>()?;
        ensure!(
            **shape == [1, ids.len() as i64, DIM as i64],
            "模型维度不匹配"
        );
        // Single, unpadded sequence. Normalizing the sum is equivalent to normalizing the mean.
        let mut vector = [0.0; DIM];
        for token in hidden.chunks_exact(DIM) {
            for (out, value) in vector.iter_mut().zip(token) {
                *out += value;
            }
        }
        let length = dot(&vector, &vector).sqrt();
        ensure!(length.is_finite() && length > 0.0, "无效向量");
        for x in &mut vector {
            *x /= length;
        }
        Ok(vector)
    }
}

// XLM-R reserves 0/1/2 for BOS, padding and EOS and 3 for the unknown piece.
fn token_id(piece: &PieceWithId) -> u32 {
    match piece.id {
        0 => 3,
        1 => 0,
        2 => 2,
        id => id + 1,
    }
}

pub fn dot(a: &Vector, b: &Vector) -> f32 {
    a.iter().zip(b).map(|(a, b)| a * b).sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires scripts/prepare-model.ps1 and a release build"]
    fn multilingual_model() -> Result<()> {
        let dir = std::env::current_exe()?
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .join("search-model");
        let mut encoder = Encoder::open(&dir)?;
        for (input, expected) in [
            ("query: virtual memory", vec![41, 1294, 12, 20513, 98323]),
            ("passage: 虚拟内存", vec![46692, 12, 6, 133710, 3182, 11189]),
            (
                "passage: Cache 缓存 🙂",
                vec![46692, 12, 2041, 1430, 6, 79922, 11189, 3143],
            ),
        ] {
            let encoded = encoder.tokenizer.encode(input)?;
            assert_eq!(encoded.iter().map(token_id).collect::<Vec<_>>(), expected);
        }
        let query = encoder.query("为什么顺序读取数组会更快？")?;
        let relevant = encoder.passages(
            "Using spatial locality, adjacent array elements share the same cache line.",
        )?;
        let unrelated = encoder.passages("Tomatoes grow well under direct sunlight.")?;
        assert!((dot(&query, &query) - 1.0).abs() < 1e-5);
        assert!(dot(&query, &relevant[0].vector) > dot(&query, &unrelated[0].vector));
        let long = encoder.passages(&"讲义".repeat(300))?;
        assert!(long.len() > 1 && long[1].start > 0);
        Ok(())
    }
}

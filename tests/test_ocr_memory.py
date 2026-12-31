"""Regression tests: RapidOCR calls must not trap OCR images in reference cycles.

Without the fix, each OCR call left OmegaConf ConfigAttributeError tracebacks in cycles that held
~34 MB of images until a full garbage collection, growing the backend by ~1 GB/min.
"""
import gc
import importlib.util
import unittest
from types import SimpleNamespace

import cv2
import numpy as np

from backend.ocr import ocr_worker

HAS_RAPIDOCR = importlib.util.find_spec('rapidocr') is not None


def sign_image():
    image = np.full((220, 900, 3), 255, np.uint8)
    cv2.putText(image, 'DAVAO CITY', (30, 140), cv2.FONT_HERSHEY_DUPLEX, 3.2, (0, 0, 0), 6, cv2.LINE_AA)
    return image


@unittest.skipUnless(HAS_RAPIDOCR, 'RapidOCR is not installed in this Python (use the project .venv)')
class RapidOcrCycleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = ocr_worker.create_engine()

    def test_detector_mean_and_std_are_plain_lists(self):
        detector = getattr(self.engine, 'text_det', None)
        # Fails loudly if a RapidOCR upgrade moved these attributes: the memory fix would be skipped.
        self.assertIsNotNone(detector, 'RapidOCR no longer has text_det; review _use_plain_detector_lists')
        for name in ('mean', 'std'):
            self.assertTrue(hasattr(detector, name), f'RapidOCR detector has no {name}; memory fix not applied')
            self.assertIs(type(getattr(detector, name)), list, f'detector.{name} is not a plain list')

    def test_ocr_calls_leave_no_reference_cycles(self):
        image = sign_image()
        self.engine(image)  # warm-up: first-call caches are not per-call garbage
        gc.collect()
        gc.disable()
        gc.set_debug(gc.DEBUG_SAVEALL)
        try:
            results = [self.engine(image) for _ in range(3)]
            gc.collect()
            trapped = [type(obj).__name__ for obj in gc.garbage]
        finally:
            gc.garbage.clear()
            gc.set_debug(0)
            gc.enable()
            gc.collect()
        self.assertNotIn('ConfigAttributeError', trapped)
        self.assertNotIn('frame', trapped)
        self.assertEqual(trapped, [], f'OCR calls left objects in reference cycles: {sorted(set(trapped))}')
        self.assertIn('DAVAO', ' '.join(results[-1].txts or ()))


class MissingDetectorAttributeTests(unittest.TestCase):
    def test_missing_attributes_log_warning_and_do_not_crash(self):
        engine = SimpleNamespace(text_det=SimpleNamespace())
        with self.assertLogs('backend.ocr.ocr_worker', level='WARNING') as logs:
            ocr_worker._use_plain_detector_lists(engine)
        self.assertIn('memory fix not applied', logs.output[0])
        with self.assertLogs('backend.ocr.ocr_worker', level='WARNING'):
            ocr_worker._use_plain_detector_lists(SimpleNamespace())

    def test_none_values_keep_rapidocr_defaults(self):
        engine = SimpleNamespace(text_det=SimpleNamespace(mean=None, std=(0.5, 0.5, 0.5)))
        ocr_worker._use_plain_detector_lists(engine)
        self.assertIsNone(engine.text_det.mean)
        self.assertEqual(engine.text_det.std, [0.5, 0.5, 0.5])


if __name__ == '__main__':
    unittest.main()

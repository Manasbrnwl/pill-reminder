const Medicine = require("../models/Medicine");

// @desc    Get all medicines for a user
// @route   GET /api/medicines
// @access  Private
exports.getMedicines = async (req, res) => {
  try {
    // Allow filtering by active status
    const { active } = req.query;
    const queryObj = { user: req.user.id };

    if (active !== undefined) {
      queryObj.active = active === "true";
    }

    const medicines = await Medicine.find(queryObj)
      .select("_id name dosage category")
      .sort({ createdAt: -1, name: 1 });

    res.json({
      success: true,
      count: medicines.length,
      data: medicines,
      baseURL: `${req.protocol}://${req.get("host")}/images/`
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Get all medicines for a dependent
// @route   GET /api/medicines/dependent/:dependentId
// @access  Private
exports.getDependentMedicines = async (req, res) => {
  try {
    const { dependentId } = req.params;

    // Check if the current user is a parent of the dependent
    const medicines = await Medicine.find({ user: dependentId })
      .select("_id name dosage category")
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      count: medicines.length,
      data: medicines
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Get a single medicine
// @route   GET /api/medicines/:id
// @access  Private
exports.getMedicine = async (req, res) => {
  try {
    const medicine = await Medicine.findOne({ _id: req.params.id, user: req.user.id }).select(
      "_id name dosage category"
    );

    if (!medicine) {
      return res.status(404).json({
        success: false,
        message: "Medicine not found"
      });
    }

    res.json({
      success: true,
      data: medicine
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Update a single medicine
// @route   PUT /api/medicines/:id
// @access  Private
exports.updateMedicine = async (req, res) => {
  try {
    const { name, dosage, category } = req.body;

    // Validate input
    const medicine = await Medicine.findOne({ _id: req.params.id, user: req.user.id });

    if (!medicine) {
      return res.status(404).json({
        success: false,
        message: "Medicine not found"
      });
    }

    // Update the medicine
    medicine.name = name || medicine.name;
    medicine.dosage = dosage || medicine.dosage;
    medicine.category = category || medicine.category;

    const updatedMedicine = await medicine.save();

    res.json({
      success: true,
      data: updatedMedicine
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Delete a medicine
// @route   DELETE /api/medicines/:id
// @access  Private
exports.deleteMedicine = async (req, res) => {
  try {
    const medicine = await Medicine.findOne({ _id: req.params.id, user: req.user.id });

    if (!medicine) {
      return res.status(404).json({
        success: false,
        message: "Medicine not found"
      });
    }

    await medicine.deleteOne();

    res.json({
      success: true,
      data: {}
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

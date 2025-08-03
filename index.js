const dotenv = require("dotenv");
const express = require("express");
const cors = require("cors");

dotenv.config();
const { ObjectId, AggregationCursor } = require("mongodb");
const admin = require("firebase-admin");
const { MongoClient, ServerApiVersion } = require("mongodb");
const jwt = require("jsonwebtoken");
const Stripe = require("stripe");

// Initialize app
const app = express();
const port = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

// Stripe Payment
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
app.post("/create-payment-intent", async (req, res) => {
  const { amount } = req.body;

  try {
    const paymentIntent = await stripe.paymentIntents.create({
      amount: amount * 100, // Stripe uses cents
      currency: "usd",
      payment_method_types: ["card"],
    });

    res.send({
      clientSecret: paymentIntent.client_secret,
    });
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

// const verifyFirebaseToken = async (req, res, next) => {
//   const authHeader = req.headers.authorization;

//   if (!authHeader || !authHeader.startsWith("Bearer ")) {
//     return res.status(401).json({ message: "Unauthorized: No token provided" });
//   }

//   const token = authHeader.split(" ")[1];

//   try {
//     const decodedToken = await admin.auth().verifyIdToken(token);

//     req.user = decodedToken;

//     next();
//   } catch (error) {
//     return res.status(401).json({ message: "Unauthorized: Invalid token" });
//   }
// };

// Test route
app.get("/", (req, res) => {
  res.send("AssignMent 12 Server is running!");
});

const uri = process.env.VITE_URI;

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
    serverSelectionTimeoutMS: 10000,
  },
});

async function run() {
  try {
    // await client.connect();
    const userCollection = client.db("ZapshipDb").collection("User");
    const donationCollection = client.db("ZapshipDb").collection("Donations");
    const favoriteCollection = client.db("ZapshipDb").collection("Favorites");
    const reviewsCollection = client.db("ZapshipDb").collection("Reviews");
    const charityRequestsCollection = client
      .db("ZapshipDb")
      .collection("charityRoleRequests");
    // custom JWT

    // JWT Endpoint: Create Token
    app.post("/jwt", async (req, res) => {
      const { email } = req.body;
      try {
        const user = await userCollection.findOne({ email });

        if (!user) {
          return res.status(404).json({ message: "User not found" });
        }
        const payload = { email: user.email, role: user.role };
        const secretKey = process.env.JWT_SECRET_KEY;
        const token = jwt.sign(payload, secretKey, { expiresIn: "1h" });

        res.send({ token });
      } catch (error) {
        res.status(500).json({ message: "Error generating JWT" });
      }
    });

    const verifyFirebaseToken = (req, res, next) => {
      // Get the token from the Authorization header
      const authHeader = req.headers.authorization;

      // If no token is provided, return unauthorized
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res
          .status(401)
          .json({ message: "Unauthorized: No token provided" });
      }

      // Extract the token
      const token = authHeader.split(" ")[1];

      try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET_KEY);

        req.user = decoded;

        next();
      } catch (error) {
        return res.status(401).json({ message: "Unauthorized: Invalid token" });
      }
    };

    // For Admin verification middleware
    const verifyAdmin = async (req, res, next) => {
      try {
        const userEmail = req.user.email;
        const user = await userCollection.findOne({ email: userEmail });

        if (user?.role !== "admin") {
          return res
            .status(403)
            .json({ message: "Access denied: Admins only" });
        }
        next();
      } catch (error) {
        res.status(500).json({ message: "Server error" });
      }
    };

    // 👑 ----------------------------- ADMIN ROUTES -----------------------------
    // admin dashboard
    app.get("/admin/stats", async (req, res) => {
      try {
        const [
          totalUsers,
          totalDonations,
          totalFavorites,
          totalCharityRequests,
          totalReviews,
        ] = await Promise.all([
          userCollection.estimatedDocumentCount(),
          donationCollection.estimatedDocumentCount(),
          favoriteCollection.estimatedDocumentCount(),
          charityRequestsCollection.estimatedDocumentCount(),
          reviewsCollection.estimatedDocumentCount(),
        ]);

        // Role breakdown
        const roles = await userCollection
          .aggregate([
            {
              $group: {
                _id: "$role",
                count: { $sum: 1 },
              },
            },
          ])
          .toArray();

        // Recent Donations Activity
        const recentDonations = await donationCollection
          .find({})
          .sort({ createdAt: -1 })
          .limit(5)
          .toArray();

        res.send({
          totalUsers,
          totalDonations,
          totalFavorites,
          totalCharityRequests,
          totalReviews,
          roleStats: roles,
          recentDonations,
        });
      } catch (err) {
        res.status(500).send({ error: "Failed to fetch stats" });
      }
    });

    // Get user role by email
    // Mark donation as featured
    app.get("/donations/verified", verifyFirebaseToken, async (req, res) => {
      try {
        const donations = await donationCollection
          .find({ isVerified: "Verified" })
          .sort({ createdAt: -1 }) // newest first
          .toArray();

        res.json(donations);
      } catch (error) {
        res.status(500).json({ message: "Server error" });
      }
    });

    app.patch("/feature/:id", verifyFirebaseToken, async (req, res) => {
      const { id } = req.params;
      try {
        const result = await donationCollection.updateOne(
          { _id: new ObjectId(id) },
          { $set: { isFeatured: true, updatedAt: new Date() } }
        );
        res.send(result);
      } catch (error) {
        res.status(500).send({ message: "Failed to feature donation" });
      }
    });

    // Remove featured flag
    app.patch("/unfeature/:id", verifyFirebaseToken, async (req, res) => {
      const { id } = req.params;
      try {
        const result = await donationCollection.updateOne(
          { _id: new ObjectId(id) },
          { $set: { isFeatured: false, updatedAt: new Date() } }
        );
        res.send(result);
      } catch (error) {
        res.status(500).send({ message: "Failed to remove feature" });
      }
    });

    app.get("/users/role/:email", verifyFirebaseToken, async (req, res) => {
      const email = req.params.email;

      try {
        const user = await userCollection.findOne({ email });
        if (!user) return res.status(404).json({ message: "User not found" });
        res.json({ role: user.role });
      } catch (err) {
        res.status(500).json({ message: "Internal server error" });
      }
    });

    // Get all users (admin only)
    app.get("/allUsers", verifyFirebaseToken, verifyAdmin, async (req, res) => {
      const result = await userCollection.find().toArray();
      res.send(result);
    });

    // Promote a user to admin (admin only)
    app.patch(
      "/users/makeAdmin/:id",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        const id = req.params.id;

        try {
          // Find the user to promote
          const userToPromote = await userCollection.findOne({
            _id: new ObjectId(id),
          });

          if (!userToPromote) {
            return res.status(404).json({ message: "User not found" });
          }

          if (userToPromote.email === "alvinmonir411@gmail.com") {
            return res
              .status(403)
              .json({ message: "Cannot change main admin role" });
          }

          // Update role to admin
          const result = await userCollection.updateOne(
            { _id: new ObjectId(id) },
            { $set: { role: "admin" } }
          );

          res.json({ message: "User promoted to admin" });
        } catch (error) {
          res.status(500).json({ message: "Server error" });
        }
      }
    );

    // Delete a user by ID (admin only)
    app.delete(
      "/users/:id",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        const targetUserId = req.params.id;
        const requesterEmail = req.user.email;

        try {
          const targetUser = await userCollection.findOne({
            _id: new ObjectId(targetUserId),
          });

          if (!targetUser) {
            return res.status(404).json({ message: "User not found" });
          }

          // Prevent deleting main admin by others
          if (
            targetUser.email === "alvinmonir411@gmail.com" &&
            requesterEmail !== "alvinmonir411@gmail.com"
          ) {
            return res
              .status(403)
              .json({ message: "You cannot delete the main admin." });
          }

          const result = await userCollection.deleteOne({
            _id: new ObjectId(targetUserId),
          });

          res.send(result);
        } catch (err) {
          res.status(500).send({ message: "Failed to delete user" });
        }
      }
    );

    // Get all charity role requests (admin only)
    app.get(
      "/charity_role_requests",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        try {
          const result = await charityRequestsCollection.find().toArray();
          res.status(200).json(result);
        } catch (error) {
          res.status(500).json({ message: "Failed to load charity requests" });
        }
      }
    );
    // Approve or reject charity role requests (admin only)

    app.patch(
      "/charity_role_requests/:id",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        const { id } = req.params;
        const { status } = req.body;

        try {
          const result = await charityRequestsCollection.updateOne(
            { _id: new ObjectId(id) },
            { $set: { requestStatus: status } }
          );

          // If approved, update user role as charity
          if (status === "Approved") {
            await userCollection.updateOne(
              { email: req.body.email },
              { $set: { role: "charity" } },
              { upsert: true }
            );
          }

          res.json({ message: `Request ${status}`, result });
        } catch (err) {
          res.status(500).json({ message: "Failed to update request" });
        }
      }
    );

    // Get donations filtered by verification status
    app.get("/donations", async (req, res) => {
      const { status } = req.query;

      let query = {};
      if (status && ["Pending", "Verified", "Rejected"].includes(status)) {
        query.isVerified = status;
      }

      try {
        const result = await donationCollection.find(query).toArray();
        res.send(result);
      } catch (err) {
        console.error("Error fetching donations:", err);
        res.status(500).send({ error: "Server error" });
      }
    });

    // Update donation verification and status (admin only)
    app.patch(
      "/donations/:id/status",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        const { id } = req.params;
        const { isVerified, status } = req.body;

        try {
          const result = await donationCollection.updateOne(
            { _id: new ObjectId(id) },
            { $set: { isVerified, status } }
          );

          if (result.modifiedCount === 0) {
            return res
              .status(404)
              .send({ error: "Donation not found or not updated" });
          }
          res.send({ message: "Status updated successfully" });
        } catch (err) {
          console.error("Error updating status:", err);
          res.status(500).send({ error: "Server error" });
        }
      }
    );

    // 👤 ----------------------------- USER ROUTES -----------------------------

    // Register new user
    app.post("/user", async (req, res) => {
      const newUser = req.body;

      try {
        const existing = await userCollection.findOne({ email: newUser.email });
        if (existing)
          return res.status(409).send({ message: "User already exists" });

        const result = await userCollection.insertOne(newUser);
        return res.status(201).send(result);
      } catch (err) {
        console.error(err);
        res.status(500).send({ message: "Server error" });
      }
    });

    // Get current user profile info
    app.get("/api/user/me", verifyFirebaseToken, async (req, res) => {
      const email = req.user.email;

      try {
        const user = await userCollection.findOne({ email });
        if (!user) {
          return res.status(404).json({ message: "User not found" });
        }

        res.json({
          name: user.name,
          photoUrl: user.photoUrl,
        });
      } catch (error) {
        console.error("Error fetching user data", error);
        res.status(500).json({ message: "Internal server error" });
      }
    });

    // Update user profile name and photo
    app.put("/api/user/update", verifyFirebaseToken, async (req, res) => {
      const { name, photoUrl } = req.body;
      const email = req.user.email;

      try {
        const updatedUser = await userCollection.updateOne(
          { email },
          { $set: { name, photoUrl } }
        );

        if (updatedUser.matchedCount === 0) {
          return res.status(404).json({ message: "User not found" });
        }

        res.json({ message: "Profile updated successfully" });
      } catch (error) {
        console.error("Error updating user profile", error);
        res.status(500).json({ message: "Internal server error" });
      }
    });

    // Update user role (e.g., downgrade) — not admin protected, so be cautious
    app.patch("/users/update-role", async (req, res) => {
      const { email, role } = req.body;
      const result = await userCollection.updateOne(
        { email },
        { $set: { role } }
      );

      res.send(result);
    });

    // Delete user by email (can be used for self-deletion)
    app.delete("/users/:email", async (req, res) => {
      const email = req.params.email;
      if (!email) {
        return res.status(400).json({ error: "Email is required" });
      }

      try {
        const user = await userCollection.findOne({ email });
        if (!user) {
          return res.status(404).json({ error: "User not found" });
        }

        const deleteResult = await userCollection.deleteOne({ email });
        if (deleteResult.deletedCount === 0) {
          return res
            .status(500)
            .json({ error: "Failed to delete user from DB" });
        }

        res.json({ message: "User deleted successfully" });
      } catch (error) {
        console.error("Error deleting user:", error);
        res.status(500).json({ error: "Internal server error" });
      }
    });

    // app.get("/getMytransection", async (req, res) => {
    //   const email = req.query.email;

    //   try {
    //     const result = await charityRequestsCollection
    //       .find({ email }) // ✅ use `find` to return a cursor
    //       .toArray(); // ✅ now you can use `.toArray()`

    //     res.send(result); // ✅ always returns an array
    //   } catch (error) {
    //     console.error("Error fetching transactions:", error);
    //     res.status(500).send({ message: "Internal Server Error" });
    //   }git remote set-url origin
    // });
    app.get("/getMytransection", async (req, res) => {
      const email = req.query.email;
      console.log("route hit");
      if (!email) {
        return res.status(400).json({ message: "Email is required" });
      }

      try {
        const result = await charityRequestsCollection
          .find({ email })
          .sort({ createdAt: -1 })
          .toArray();

        res.status(200).json(result);
      } catch (error) {
        console.error("Error fetching transactions:", error.message);
        res.status(500).json({ message: "Internal Server Error" });
      }
    });

    // 👨‍🍳 ----------------------------- RESTAURANT ROUTES -----------------------------

    // Add new donation (restaurant)
    app.post("/donations", verifyFirebaseToken, async (req, res) => {
      try {
        const donation = req.body;
        donation.isVerified = "Pending";
        donation.donationStatus = "Available";
        donation.createdAt = new Date();

        const result = await donationCollection.insertOne(donation);
        res.send(result);
      } catch (error) {
        console.error("Error adding donation:", error);
        res.status(500).send({ message: "Failed to add donation" });
      }
    });

    // Get donations by restaurant email
    app.get("/my-donations", async (req, res) => {
      try {
        const {
          email,
          page = 1,
          limit = 10,
          search = "",
          sortField = "createdAt",
          sortOrder = "desc",
        } = req.query;

        const query = {};
        if (email) {
          query.restaurantEmail = email.trim(); // Ensure no extra space
        }

        if (search) {
          query.$or = [
            { title: { $regex: search, $options: "i" } },
            { foodType: { $regex: search, $options: "i" } },
          ];
        }

        const sort = {};
        sort[sortField] = sortOrder === "asc" ? 1 : -1;

        const skip = (parseInt(page) - 1) * parseInt(limit);

        const total = await donationCollection.countDocuments(query);
        const donations = await donationCollection
          .find(query)
          .sort(sort)
          .skip(skip)
          .limit(parseInt(limit))
          .toArray();

        res.json({
          donations,
          pagination: {
            total,
            page: parseInt(page),
            limit: parseInt(limit),
            totalPages: Math.ceil(total / limit),
          },
        });
      } catch (error) {
        console.error("❌ Error in /my-donations:", error);
        res.status(500).json({ error: "Failed to fetch donations" });
      }
    });

    // Get all verified donations
    app.get("/alldonations", verifyFirebaseToken, async (req, res) => {
      try {
        const {
          search = "",
          sortField = "createdAt",
          sortOrder = "desc",
          page = 1,
          limit = 10,
        } = req.query;

        const query = {
          isVerified: "Verified",
          location: { $regex: search, $options: "i" }, // case-insensitive search on location
        };

        const skip = (parseInt(page) - 1) * parseInt(limit);
        const sort = { [sortField]: sortOrder === "asc" ? 1 : -1 };

        const [donations, totalCount] = await Promise.all([
          donationCollection
            .find(query)
            .sort(sort)
            .skip(skip)
            .limit(parseInt(limit))
            .toArray(),
          donationCollection.countDocuments(query),
        ]);

        const totalPages = Math.ceil(totalCount / parseInt(limit));

        res.send({
          donations,
          pagination: {
            page: parseInt(page),
            totalPages,
            totalCount,
          },
        });
      } catch (error) {
        console.error("❌ Error in /alldonations:", error);
        res.status(500).send({ message: "Server error" });
      }
    });

    // Delete a donation by ID
    app.delete("/donations/:id", verifyFirebaseToken, async (req, res) => {
      const { id } = req.params;
      const result = await donationCollection.deleteOne({
        _id: new ObjectId(id),
      });
      res.send(result);
    });

    // Get single donation by ID
    app.get("/donations/:id", verifyFirebaseToken, async (req, res) => {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).send({ message: "Invalid donation ID" });
      }

      const donation = await donationCollection.findOne({
        _id: new ObjectId(id),
      });
      if (!donation) {
        return res.status(404).send({ message: "Donation not found" });
      }

      res.send(donation);
    });

    // Update donation by ID
    app.put("/donations/:id", verifyFirebaseToken, async (req, res) => {
      const id = req.params.id;
      const updatedDonation = { ...req.body, status: "Pending" };
      const result = await donationCollection.updateOne(
        { _id: new ObjectId(id) },
        { $set: updatedDonation }
      );
      res.send(result);
    });

    // Get donations for restaurant with optional status filter
    app.get("/restaurant/donations", verifyFirebaseToken, async (req, res) => {
      const { email, status } = req.query;

      const filter = { restaurantEmail: email };
      if (status) filter.status = status;

      try {
        const donations = await donationCollection
          .find(filter)
          .sort({ createdAt: -1 })
          .toArray();

        res.send(donations);
      } catch (err) {
        console.error(err);
        res.status(500).json({ message: "Server error" });
      }
    });
    // for restrurent statics

    // Respond to donation request (accept/reject)
    app.patch(
      "/donations/:id/respond",
      verifyFirebaseToken,
      async (req, res) => {
        const { id } = req.params;
        const { action } = req.body; // expected: "accept" or "reject"

        try {
          const filter = { _id: new ObjectId(id), status: "Requested" };

          let updateDoc = {};

          if (action === "accept") {
            updateDoc = {
              $set: {
                status: "Accepted",
                donationStatus: "Requested",
                Pickupstatus: "Pending",
              },
            };
          } else if (action === "reject") {
            updateDoc = {
              $set: {
                status: "Rejected",
                donationStatus: "Available",
                Pickupstatus: "Cancelled",
                charityName: null,
                requestedBy: null,
                requestDescription: null,
                requestPickupTime: null,
              },
            };
          } else {
            return res.status(400).json({ message: "Invalid action" });
          }

          const result = await donationCollection.updateOne(filter, updateDoc);

          if (result.modifiedCount === 0) {
            return res.status(404).json({
              message: "No donation updated, maybe wrong status or ID",
            });
          }

          res.json({ message: `Donation request ${action}ed successfully` });
        } catch (error) {
          console.error("Error responding to donation request:", error);
          res.status(500).json({ message: "Internal server error" });
        }
      }
    );

    // 👼 ----------------------------- CHARITY ROUTES -----------------------------

    // ------------🔒 Charity Protected Routes (Require Charity Role)----------------
    // for charity dashboard

    // Route to fetch charity dashboard data
    app.get(
      "/charity/dashboard-stats",
      verifyFirebaseToken,
      async (req, res) => {
        try {
          const userEmail = req.user.email;
          const totalRequests = await donationCollection.countDocuments({
            requestedBy: userEmail,
          });
          const pendingRequests = await donationCollection.countDocuments({
            requestedBy: userEmail,
            donationStatus: "Requested",
          });
          const confirmedPickups = await donationCollection.countDocuments({
            requestedBy: userEmail,
            donationStatus: "Successfully Donated",
          });
          const totalFavorites = await favoriteCollection.countDocuments({
            charityEmail: userEmail,
          });
          const recentRequests = await donationCollection
            .find({ requestedBy: userEmail })
            .sort({ createdAt: -1 })
            .limit(5)
            .toArray();
          const avgRatingAgg = await reviewsCollection
            .aggregate([
              { $match: { charityEmail: userEmail } },
              {
                $group: {
                  _id: "$charityEmail",
                  avgRating: { $avg: "$rating" },
                },
              },
            ])
            .toArray();
          const avgRating = avgRatingAgg.length
            ? avgRatingAgg[0].avgRating.toFixed(1)
            : 0;
          res.json({
            totalRequests,
            pendingRequests,
            confirmedPickups,
            totalFavorites,
            recentRequests,
            avgRating,
          });
        } catch (err) {
          res.status(500).json({ error: err.message });
        }
      }
    );
    // get in again
    // for get pending request on myrequests
    app.get("/charity/my-requests", verifyFirebaseToken, async (req, res) => {
      try {
        const email = req.query.email;
        if (!email) return res.status(400).json({ message: "Email required" });

        const requests = await donationCollection
          .find({
            requestedBy: email,
            status: "Requested",
            Pickupstatus: "Pending",
          })
          .sort({ createdAt: -1 })
          .toArray();

        res.json(requests);
      } catch (error) {
        res.status(500).json({ message: "Failed to fetch requests", error });
      }
    });
    app.delete(
      "/charity/cancel-request/:id",
      verifyFirebaseToken,
      async (req, res) => {
        console.log(req.user.email);
        try {
          const id = req.params.id;

          const result = await donationCollection.updateOne(
            {
              _id: new ObjectId(id),
              requestedBy: req.user.email,
            },
            {
              $set: {
                requestedBy: null,
                charityName: null,
                requestDescription: null,
                requestPickupTime: null,
                donationStatus: "Available",
                status: "Pending",
              },
            }
          );

          if (result.modifiedCount === 0) {
            return res
              .status(400)
              .json({ message: "Request not found or cannot be canceled." });
          }

          res.json({ message: "Request successfully cancelled." });
        } catch (error) {
          res.status(500).json({ message: "Cancel request failed", error });
        }
      }
    );

    // ✅ 1. Get all donation requests made by this charity
    app.get("/requests", verifyFirebaseToken, async (req, res) => {
      const email = req.query.email;
      console.log(email);
      const result = await donationCollection
        .find({ requestedBy: email })
        .toArray();
      res.send(result);
    });

    // ✅ 2. Cancel a donation request (only if status is 'Pending')
    app.delete(
      "/donations/cancel-request/:id",
      verifyFirebaseToken,
      async (req, res) => {
        const id = req.params.id;
        const filter = { _id: new ObjectId(id), status: "Pending" };
        const result = await donationCollection.deleteOne(filter);
        res.send(result);
      }
    );

    // ✅ 3. Get pickups assigned to this charity (Pickupstatus: 'Pending')
    app.get("/pickups", verifyFirebaseToken, async (req, res) => {
      const email = req.query.email;
      const result = await donationCollection
        .find({
          requestedBy: email,
          Pickupstatus: "Pending",
          status: "Accepted",
        })
        .toArray();
      res.send(result);
    });

    // ✅ 5. Get received donations (already picked up by this charity)
    // app.get("/donate", verifyFirebaseToken, async (req, res) => {
    //   const email = req.query.email;
    //   const result = await donationCollection
    //     .find({ requestedBy: email, Pickupstatus: "Confirmed" })
    //     .sort({ updatedAt: -1 })
    //     .toArray();
    //   res.send(result);
    // });

    //
    // for AggregationCursor
    app.get("/donate", verifyFirebaseToken, async (req, res) => {
      try {
        const email = req.query.email;

        const donations = await donationCollection
          .find({
            requestedBy: email,
          })
          .toArray();

        res.send(donations);
      } catch (err) {
        res
          .status(500)
          .json({ message: "Failed to fetch received donations", error: err });
      }
    });

    // ✅ 6. Get all Stripe transactions for charity role request
    app.get("/payments/charity", verifyFirebaseToken, async (req, res) => {
      const email = req.query.email; // ✅ correct

      const result = await charityRequestsCollection
        .find({ email: email })
        .sort({ date: -1 })
        .toArray();

      res.send(result);
    });

    // Submit charity role request
    app.get("/charity_role_requests/check/:email", async (req, res) => {
      const { email } = req.params;

      try {
        const existingRequest = await charityRequestsCollection.findOne({
          userEmail: email,
        });

        if (existingRequest) {
          return res.send({
            applied: true,
            status: existingRequest.status,
          });
        } else {
          return res.send({ applied: false });
        }
      } catch (error) {
        return res.status(500).send({ message: "Internal server error" });
      }
    });

    app.post("/charity_role_requests", async (req, res) => {
      try {
        const { email } = req.body;

        const exists = await charityRequestsCollection.findOne({ email });
        if (exists) {
          return res.status(400).json({ message: "Already applied." });
        }

        const result = await charityRequestsCollection.insertOne({
          ...req.body,
          createdAt: new Date(), // just override to make sure timestamp exists
        });

        res.status(201).json({
          message: "Request submitted.",
          insertedId: result.insertedId,
        });
      } catch (err) {
        res.status(500).json({ message: "Something went wrong." });
      }
    });

    // Request a donation (Charity user)
    app.patch(
      "/donations/:id/request",
      verifyFirebaseToken,
      async (req, res) => {
        const donationId = req.params.id;
        const userEmail = req.user.email;
        const { charityName, description, pickupTime } = req.body;

        try {
          // Update donation request fields and status
          const result = await donationCollection.updateOne(
            { _id: new ObjectId(donationId), donationStatus: "Available" },
            {
              $set: {
                donationStatus: "Requested",
                status: "Requested",
                requestedBy: userEmail,
                charityName,
                requestDescription: description,
                requestPickupTime: pickupTime,
                Pickupstatus: "Pending",
              },
            }
          );

          if (result.matchedCount === 0) {
            return res
              .status(400)
              .json({ message: "Donation not available or already requested" });
          }

          res.json({ message: "Donation requested successfully" });
        } catch (error) {
          res.status(500).json({ message: "Server error" });
        }
      }
    );

    // Confirm pickup of donation by charity
    app.patch(
      "/donations/:id/pickup",
      verifyFirebaseToken,
      async (req, res) => {
        const { id } = req.params;
        const userEmail = req.user.email;

        try {
          // Make sure only the charity who requested can confirm pickup
          const donation = await donationCollection.findOne({
            _id: new ObjectId(id),
            requestedBy: userEmail,
          });

          if (!donation) {
            return res
              .status(403)
              .json({ message: "You are not authorized to confirm pickup" });
          }

          const updateResult = await donationCollection.updateOne(
            { _id: new ObjectId(id) },
            {
              $set: {
                donationStatus: "Successfully Donated",
                status: "Donated",
                Pickupstatus: "Piked-Up",
              },
            }
          );

          res.json({ message: "Pickup confirmed successfully" });
        } catch (error) {
          res.status(500).json({ message: "Server error" });
        }
      }
    );

    // Add to favorites (Charity user)
    app.post("/favorites", verifyFirebaseToken, async (req, res) => {
      try {
        const favorite = req.body;

        // Prevent duplicate favorites for same user and donation
        const existingFavorite = await favoriteCollection.findOne({
          userEmail: favorite.userEmail,
          donationId: favorite.donationId,
        });

        if (existingFavorite) {
          return res.status(409).json({ message: "Already in favorites" });
        }

        const result = await favoriteCollection.insertOne(favorite);

        res.status(201).json(result);
      } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Server error" });
      }
    });

    // Get favorites by user email

    app.get("/favorites", verifyFirebaseToken, async (req, res) => {
      const email = req.query.email;

      try {
        // Step 1: Get all favorites for the user
        const favorites = await favoriteCollection
          .find({ userEmail: email })
          .toArray();

        // Extract donation IDs from favorites
        const donationIds = favorites.map(
          (fav) => new ObjectId(fav.donationId)
        );

        // Step 2: Fetch all related donation documents
        const donations = await donationCollection
          .find({ _id: { $in: donationIds } })
          .toArray();

        // Step 3: For each donation, find the matching favorite and attach favoriteId
        const donationsWithFavoriteId = donations.map((donation) => {
          const match = favorites.find(
            (fav) => fav.donationId === donation._id.toString()
          );
          return {
            ...donation,
            favoriteId: match?._id.toString(), // favorite document _id as string
          };
        });

        res.json(donationsWithFavoriteId);
      } catch (error) {
        console.error("Error fetching favorites:", error);
        res.status(500).json({ message: "Server error" });
      }
    });

    // Remove from favorites by ID
    app.delete("/favorites/:id", verifyFirebaseToken, async (req, res) => {
      const id = req.params.id;

      try {
        const result = await favoriteCollection.deleteOne({
          _id: new ObjectId(id),
        });

        res.json({
          message: "Favorite removed",
          deletedCount: result.deletedCount,
        });
      } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Server error" });
      }
    });

    // Add review
    app.post("/reviews", verifyFirebaseToken, async (req, res) => {
      try {
        const review = req.body;
        review.createdAt = new Date();

        const result = await reviewsCollection.insertOne(review);

        res.status(201).json(result);
      } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Server error" });
      }
    });

    // Get all reviews
    app.get("/reviews", async (req, res) => {
      try {
        const reviews = await reviewsCollection.find().toArray();
        res.json(reviews);
      } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Server error" });
      }
    });
    app.get("/reviews/user/:email", async (req, res) => {
      const userEmail = req.params.email;
      console.log(userEmail);

      try {
        const reviews = await reviewsCollection
          .find({ reviewerEmail: userEmail })
          .toArray();

        res.json(reviews);
      } catch (error) {
        console.error("Failed to fetch reviews:", error);
        res.status(500).json({ message: "Server error" });
      }
    }); // DELETE /reviews/:id
    app.delete("/reviews/:id", async (req, res) => {
      const reviewId = req.params.id;

      try {
        const result = await reviewsCollection.deleteOne({
          _id: new ObjectId(reviewId),
        });

        if (result.deletedCount === 0) {
          return res.status(404).json({ message: "Review not found" });
        }

        res.json({ message: "Review deleted successfully" });
      } catch (error) {
        console.error("Failed to delete review:", error);
        res.status(500).json({ message: "Server error" });
      }
    });
    // GET /donations/featured
    app.get("/featured", async (req, res) => {
      try {
        const featuredDonations = await donationCollection
          .find({ isFeatured: true, isVerified: "Verified" })
          .toArray();

        res.json(featuredDonations);
      } catch (error) {
        console.error("Error fetching featured donations:", error);
        res.status(500).json({ message: "Internal Server Error" });
      }
    });
    app.get(
      "/restaurant-donation-stats",
      verifyFirebaseToken,
      async (req, res) => {
        try {
          const { email } = req.query;
          if (!email) {
            return res.status(400).send({ message: "Missing email" });
          }

          const donations = await donationCollection
            .find({ restaurantEmail: email, isVerified: "Verified" })
            .toArray();

          if (donations.length === 0) {
            return res
              .status(404)
              .send({ message: "No donations found for this restaurant" });
          }

          const stats = donations
            .map((donation) => {
              const quantity = donation.quantity
                ? parseInt(donation.quantity.replace(/\D/g, ""))
                : 0;
              return {
                foodType: donation.foodType,
                quantity,
                status: donation.status,
              };
            })
            .reduce((acc, { foodType, quantity, status }) => {
              if (acc[foodType]) {
                acc[foodType].totalQuantity += quantity;
                acc[foodType].count += 1;
                if (status === "Accepted") {
                  acc[foodType].acceptedCount += 1;
                }
              } else {
                acc[foodType] = {
                  foodType,
                  totalQuantity: quantity,
                  count: 1,
                  acceptedCount: status === "Accepted" ? 1 : 0,
                };
              }
              return acc;
            }, {});

          const result = Object.values(stats).map((item) => ({
            ...item,
            averageQuantity: item.totalQuantity / item.count,
            acceptanceRate: item.acceptedCount / item.count,
          }));

          // Calculate total donations
          const totalDonations = donations.reduce((acc, donation) => {
            const quantity = donation.quantity
              ? parseInt(donation.quantity.replace(/\D/g, ""))
              : 0;
            return acc + quantity;
          }, 0);

          res.send({
            totalDonations,
            stats: result,
          });
        } catch (error) {
          console.error("❌ Error in /restaurant-donation-stats:", error);
          res.status(500).send({ message: "Server error" });
        }
      }
    );

    // for latest charity request
    app.get("/charity-requests/latest", async (req, res) => {
      try {
        const latestRequests = await charityRequestsCollection
          .find({ requestStatus: "Pending" })
          .sort({ createdAt: -1 })
          .limit(4)
          .toArray();

        res.json(latestRequests);
      } catch (error) {
        res.status(500).send("Server error");
      }
    });
    app.get("/user/stats", verifyFirebaseToken, async (req, res) => {
      try {
        const userEmail = req.user.email;

        const totalDonations = await donationCollection.countDocuments({
          requestedBy: userEmail,
        });
        const successfulPickups = await donationCollection.countDocuments({
          requestedBy: userEmail,
          status: "Donated",
          donationStatus: "Successfully Donated",
        });
        const totalFavorites = await favoriteCollection.countDocuments({
          userEmail,
        });
        const totalReviews = await reviewsCollection.countDocuments({
          reviewerEmail: userEmail,
        });

        res.json({
          totalDonations,
          successfulPickups,
          totalFavorites,
          totalReviews,
        });
      } catch (error) {
        res
          .status(500)
          .json({ message: "Failed to get user stats", error: error.message });
      }
    });

    // Start listening
    app.listen(port, () => {
      console.log(`Server is running on port ${port}`);
    });
  } finally {
    // You may optionally close the client here if needed
  }
}

run().catch(console.dir);
